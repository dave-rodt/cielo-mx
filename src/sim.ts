import * as Cesium from 'cesium';
import { FlightModel } from './flight/model';
import { CJ3 } from './flight/aircraft';
import { isa } from './flight/atmosphere';
import { clamp } from './flight/math';
import { windAt } from './weather/wind';
import { AircraftView, bodyFrame } from './globe/aircraftView';
import type { SpawnPose } from './globe/globe';
import type { Controls } from './ui/controls';
import type { Hud } from './ui/hud';
import type { Weather, Conditions } from './weather/weather';
import { Gusts, estimateTurbulence, type TurbResult } from './weather/turbulence';

const STEP = 1 / 60, KT = 1 / 1.94384;
type Cam = 'chase' | 'cockpit' | 'orbit';
const CAMS: Cam[] = ['chase', 'cockpit', 'orbit'];

// Connects the flight model to Cesium: fixed-step physics, aircraft model, cameras, HUD.
export class Sim {
  model = new FlightModel(CJ3);
  running = false; paused = false; cam: Cam = 'chase';
  camOverride = false; // true while something else (following a real flight) controls the camera
  onRestart: () => void = () => {};
  onExit: () => void = () => {};
  private view: AircraftView | null = null;
  private last = performance.now(); private acc = 0; private groundH = NaN;
  private pos = new Cesium.Cartesian3(); private carto = new Cesium.Cartographic();
  private orbit: Cesium.Entity | null = null;

  private gusts = new Gusts();
  private shakeGen = new Gusts(Math.random, 0.15);
  turb: TurbResult = { edr: 0, level: 'none', parts: [], sigmaH: 0 };
  private relief = 0; private reliefAt = 0;
  private cond: Conditions | null = null;

  constructor(private viewer: Cesium.Viewer, private controls: Controls, private hud: Hud, private weather: Weather) {
    viewer.scene.preUpdate.addEventListener(() => this.tick());
    const a = controls.actions, m = this.model;
    a.gear = () => m.toggleGear();
    a.flapsDown = () => m.setFlaps(m.flapIdx + 1);
    a.flapsUp = () => m.setFlaps(m.flapIdx - 1);
    a.camera = () => this.setCam(CAMS[(CAMS.indexOf(this.cam) + 1) % CAMS.length]);
    a.pause = () => { this.paused = !this.paused; };
    a.trim = () => { m.autoTrim = !m.autoTrim; };
    a.restart = () => this.onRestart();
    a.exit = () => { this.stop(); this.onExit(); };
  }

  start(p: SpawnPose) {
    const m = this.model, g = p.groundH;
    const lat = Cesium.Math.toRadians(p.lat), lon = Cesium.Math.toRadians(p.lon), psi = Cesium.Math.toRadians(p.headingDeg);
    // Dataset elevations are above sea level; Cesium heights are above the ellipsoid. Their difference at the runway
    // gives the offset used for altitude and air density (estimated, treated as constant over the flight).
    const mslOffset = p.datasetElevM - g;
    this.groundH = g;
    if (p.kind === 'ground') {
      m.place({ lat, lon, h: g + CJ3.gear.cgHeightM - 0.02, psi, mslOffset, onGround: true, flapIdx: 1, throttle: 0 });
    } else {
      const h = g + p.upM;
      const sigma = isa(h + mslOffset).sigma;
      m.place({ lat, lon, h, psi, mslOffset, onGround: false, tasMps: 130 * KT / Math.sqrt(sigma), gammaRad: -3 * Math.PI / 180, gearDown: true, flapIdx: 2 });
    }
    this.controls.setThrottle(m.throttle);
    this.controls.state.elev = this.controls.state.ail = this.controls.state.rud = 0;
    this.view ??= new AircraftView(this.viewer.scene);
    this.running = true; this.paused = false; this.acc = 0; this.last = performance.now();
    this.hud.show(true);
    this.setCam(this.cam);
  }

  stop() {
    this.running = false; this.view?.destroy(); this.view = null;
    this.viewer.trackedEntity = undefined;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
    this.hud.show(false);
  }

  setCam(c: Cam) {
    this.cam = c;
    this.viewer.scene.screenSpaceCameraController.enableInputs = c === 'orbit';
    if (c === 'orbit') {
      this.orbit ??= this.viewer.entities.add({
        position: new Cesium.CallbackPositionProperty(() => this.pos, false),
        point: { pixelSize: 1, color: Cesium.Color.TRANSPARENT },
        viewFrom: new Cesium.Cartesian3(-45, 0, 14),
      });
      this.viewer.trackedEntity = this.orbit;
    } else {
      this.viewer.trackedEntity = undefined;
      this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
  }

  private tick() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.running) return;
    const inp = this.controls.update(dt);
    this.cond = this.weather.conditions; // once per frame
    this.updateTurbulence(now);
    if (!this.paused) {
      this.acc += dt;
      let n = 0;
      for (; this.acc >= STEP && n < 8; n++, this.acc -= STEP) this.step(inp);
      if (n === 8) this.acc = 0;
    }
    this.render();
  }

  private step(inp: ReturnType<Controls['update']>) {
    const m = this.model, c = this.carto;
    c.longitude = m.lon; c.latitude = m.lat;
    const g = this.viewer.scene.globe.getHeight(c);
    // Terrain tiles change detail as the camera moves. Limit how fast the ground height may change so it never pops.
    if (g !== undefined) this.groundH += clamp(g - this.groundH, -0.2, 0.2);
    const cd = this.cond!, mean = windAt(cd.profile, m.h + m.mslOffset);
    this.gusts.tau = clamp(150 / Math.max(30, m.out.tas), 0.5, 4); // correlation length about 150 m
    const gv = this.gusts.step(STEP, this.turb.sigmaH);
    m.step(STEP, inp, { groundH: this.groundH, wind: [mean[0] + gv[0], mean[1] + gv[1], gv[2]], dT: cd.dT });
  }

  // Rough terrain within 10 km (highest minus lowest sample). Needs loaded terrain tiles, so unloaded points are skipped.
  private sampleRelief(): number {
    const m = this.model, c = new Cesium.Cartographic(), hs: number[] = [];
    for (let i = 0; i < 12; i++) {
      const b = i * Math.PI / 6;
      c.latitude = m.lat + Math.cos(b) * 10000 / 6371000; c.longitude = m.lon + Math.sin(b) * 10000 / (6371000 * Math.cos(m.lat));
      const h = this.viewer.scene.globe.getHeight(c);
      if (h !== undefined) hs.push(h);
    }
    return hs.length >= 6 ? Math.max(...hs) - Math.min(...hs) : 0;
  }

  private updateTurbulence(now: number) {
    const m = this.model, cd = this.cond!;
    if (now - this.reliefAt > 2000) { this.relief = this.sampleRelief(); this.reliefAt = now; }
    const alt = m.h + m.mslOffset, w = windAt(cd.profile, alt), D = 180 / Math.PI;
    this.turb = estimateTurbulence({
      aglM: Number.isFinite(m.out.aglM) ? m.out.aglM : 0, altMsl: alt, surfaceWindMs: cd.surfaceWindMs, gustMs: cd.gustMs, profile: cd.profile,
      capeJkg: cd.capeJkg, cloudPct: cd.cloudPct, cb: cd.cb, reliefM: this.relief, windAtAltMs: Math.hypot(w[0], w[1]),
      pirep: this.weather.pirepNear(m.lat * D, m.lon * D, alt), override: cd.turbOverride,
    });
  }

  // Camera shake from turbulence: small random rotation of the view (and a hint of position). Calm air = none.
  private shakeView(dir: Cesium.Cartesian3, up: Cesium.Cartesian3, gain: number) {
    const amp = clamp(this.turb.edr / 0.5, 0, 1.2) * (this.model.onGround ? 0.2 : 1) * gain;
    if (amp < 0.01) return { dir, up };
    const s = this.shakeGen.step(1 / 60, 1), A = 0.006 * amp; // up to about 0.35 degrees at severe
    const right = Cesium.Cartesian3.cross(dir, up, new Cesium.Cartesian3());
    const d = Cesium.Cartesian3.normalize(Cesium.Cartesian3.add(dir, Cesium.Cartesian3.add(Cesium.Cartesian3.multiplyByScalar(right, s[0] * A, new Cesium.Cartesian3()), Cesium.Cartesian3.multiplyByScalar(up, s[1] * A, new Cesium.Cartesian3()), new Cesium.Cartesian3()), new Cesium.Cartesian3()), new Cesium.Cartesian3());
    const u = Cesium.Cartesian3.normalize(Cesium.Cartesian3.add(up, Cesium.Cartesian3.multiplyByScalar(right, s[2] * A * 2, new Cesium.Cartesian3()), new Cesium.Cartesian3()), new Cesium.Cartesian3());
    const fix = Cesium.Cartesian3.subtract(u, Cesium.Cartesian3.multiplyByScalar(d, Cesium.Cartesian3.dot(u, d), new Cesium.Cartesian3()), new Cesium.Cartesian3());
    return { dir: d, up: Cesium.Cartesian3.normalize(fix, new Cesium.Cartesian3()) };
  }

  private render() {
    const m = this.model, f = bodyFrame(m.lat, m.lon, m.h, m.q);
    this.pos = f.pos;
    this.view?.update(f.matrix, m.gearDown, this.cam !== 'cockpit');
    const up = new Cesium.Cartesian3(-f.ez.x, -f.ez.y, -f.ez.z);
    if (this.camOverride) { /* the camera belongs to someone else */ }
    else if (this.cam === 'chase') {
      // Camera 30 m behind and 8 m above, tilted down 5 degrees so the aircraft sits in the lower middle of the screen.
      const t = 0.09, c = Math.cos(t), s = Math.sin(t);
      const dir = new Cesium.Cartesian3(f.ex.x * c + f.ez.x * s, f.ex.y * c + f.ez.y * s, f.ex.z * c + f.ez.z * s);
      const upT = new Cesium.Cartesian3(up.x * c + f.ex.x * s, up.y * c + f.ex.y * s, up.z * c + f.ex.z * s);
      const sh = this.shakeView(dir, upT, 1);
      this.viewer.camera.setView({ destination: f.at([-30, 0, -8]), orientation: { direction: sh.dir, up: sh.up } });
    }
    else if (this.cam === 'cockpit') { const sh = this.shakeView(f.ex, up, 1.6); this.viewer.camera.setView({ destination: f.at([3.4, -0.45, -0.9]), orientation: { direction: sh.dir, up: sh.up } }); }
    this.hud.update(m, { camera: this.cam, paused: this.paused, autoTrim: m.autoTrim, turb: this.turb });
  }
}

import * as Cesium from 'cesium';
import { FlightModel } from './flight/model';
import { CJ3 } from './flight/aircraft';
import { isa } from './flight/atmosphere';
import { clamp, qNlerp, type Q } from './flight/math';
import { windAt } from './weather/wind';
import { AircraftView, bodyFrame } from './globe/aircraftView';
import { beforeFrame, type SpawnPose } from './globe/globe';
import type { Controls } from './ui/controls';
import type { Hud } from './ui/hud';
import type { Weather, Conditions } from './weather/weather';
import { Gusts, estimateTurbulence, type TurbResult } from './weather/turbulence';

const STEP = 1 / 60, KT = 1 / 1.94384;
// Chase camera lag: its attitude eases toward the aircraft's with this time constant (s), so bumps and quick rolls show on the
// aircraft first and the horizon follows smoothly. Taste value; 0 = rigid camera.
const CHASE_LAG_S = 0.3;
// Scratch vectors for the camera math (no new objects per frame).
const V = () => new Cesium.Cartesian3();
const sDir = V(), sUp = V(), sRight = V(), sTmp = V(), sTmp2 = V(), sDst = V(), sOutDir = V(), sOutUp = V();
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
  // State before the last physics step. Each frame draws a blend of it and the current state (physics runs at a fixed 60 Hz,
  // frames do not), so motion stays even when a frame gets 0 or 2 physics steps.
  private prev = { lat: 0, lon: 0, h: 0, q: [1, 0, 0, 0] as Q };
  private camQ: Q | null = null; // chase camera attitude (lags the aircraft's), null = snap on the next frame
  private frameDt = 0;
  private orbit: Cesium.Entity | null = null;

  private gusts = new Gusts();
  private shakeGen = new Gusts(Math.random, 0.15);
  private buffetGen = new Gusts(Math.random, 0.04); // faster shake for the stall buffet
  turb: TurbResult = { edr: 0, level: 'none', parts: [], sigmaH: 0 };
  private relief = 0; private reliefAt = 0;
  private cond: Conditions | null = null;

  constructor(private viewer: Cesium.Viewer, private controls: Controls, private hud: Hud, private weather: Weather) {
    beforeFrame.addEventListener(() => this.tick());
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
    this.savePrev(); this.camQ = null;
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
    this.cam = c; this.camQ = null;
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
    this.last = now; this.frameDt = dt;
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

  private savePrev() { const m = this.model, p = this.prev; p.lat = m.lat; p.lon = m.lon; p.h = m.h; p.q = m.q; }

  private step(inp: ReturnType<Controls['update']>) {
    const m = this.model, c = this.carto;
    this.savePrev();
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

  // Camera shake from turbulence and from the stall buffet: small random rotation of the view. Calm air = none.
  // The buffet is a warning cue (a real wing shakes as the airflow starts to separate). It starts at 85% of the stall angle
  // of attack and is full at the stall; its strength is a taste value, not modeled aerodynamics. Writes into scratch vectors.
  private shakeView(dir: Cesium.Cartesian3, up: Cesium.Cartesian3, gain: number) {
    const C = Cesium.Cartesian3, m = this.model, o = m.out;
    const turb = clamp(this.turb.edr / 0.5, 0, 1.2) * (m.onGround ? 0.2 : 1);
    const buffet = m.onGround || o.aStall <= 0 ? 0 : clamp((o.alpha - 0.85 * o.aStall) / (0.15 * o.aStall), 0, 1);
    if (turb + buffet < 0.01) return { dir, up };
    const dt = this.paused ? 0 : this.frameDt, s = this.shakeGen.step(dt, 1), b = this.buffetGen.step(dt, 1);
    const A = 0.006 * turb * gain, B = 0.003 * buffet * gain; // turbulence up to about 0.35 degrees at severe
    const x = s[0] * A + b[0] * B, y = s[1] * A + b[1] * B, r = s[2] * A * 2 + b[2] * B;
    const right = C.cross(dir, up, sRight);
    C.add(C.multiplyByScalar(right, x, sTmp), C.multiplyByScalar(up, y, sTmp2), sTmp);
    const d = C.normalize(C.add(dir, sTmp, sOutDir), sOutDir);
    const u = C.normalize(C.add(up, C.multiplyByScalar(right, r, sTmp), sTmp), sTmp);
    C.subtract(u, C.multiplyByScalar(d, C.dot(u, d), sTmp2), sOutUp);
    return { dir: d, up: C.normalize(sOutUp, sOutUp) };
  }

  private render() {
    const m = this.model, p = this.prev, a = this.paused ? 1 : clamp(this.acc / STEP, 0, 1);
    const lat = p.lat + (m.lat - p.lat) * a, lon = p.lon + (m.lon - p.lon) * a, h = p.h + (m.h - p.h) * a, q = qNlerp(p.q, m.q, a);
    let f = bodyFrame(lat, lon, h, q);
    Cesium.Cartesian3.clone(f.pos, this.pos);
    this.view?.update(f.matrix, m.gearDown, this.cam !== 'cockpit');
    const C = Cesium.Cartesian3;
    if (this.camOverride) { /* the camera belongs to someone else */ }
    else if (this.cam === 'chase') {
      // The camera's attitude lags the aircraft's (CHASE_LAG_S). The camera sits at a fixed offset in that lagging frame,
      // so the aircraft stays put on screen while the horizon catches up.
      this.camQ = this.camQ ? qNlerp(this.camQ, q, 1 - Math.exp(-this.frameDt / CHASE_LAG_S)) : q;
      f = bodyFrame(lat, lon, h, this.camQ);
      // Camera 30 m behind and 8 m above, tilted down 5 degrees so the aircraft sits in the lower middle of the screen.
      const t = 0.09, c = Math.cos(t), s = Math.sin(t);
      const dir = C.fromElements(f.ex.x * c + f.ez.x * s, f.ex.y * c + f.ez.y * s, f.ex.z * c + f.ez.z * s, sDir);
      const up = C.fromElements(-f.ez.x * c + f.ex.x * s, -f.ez.y * c + f.ex.y * s, -f.ez.z * c + f.ex.z * s, sUp);
      const sh = this.shakeView(dir, up, 1);
      this.viewer.camera.setView({ destination: f.at([-30, 0, -8], sDst), orientation: { direction: sh.dir, up: sh.up } });
    }
    else if (this.cam === 'cockpit') {
      const up = C.negate(f.ez, sUp), sh = this.shakeView(C.clone(f.ex, sDir), up, 1.6);
      this.viewer.camera.setView({ destination: f.at([3.4, -0.45, -0.9], sDst), orientation: { direction: sh.dir, up: sh.up } });
    }
    this.hud.update(m, { camera: this.cam, paused: this.paused, autoTrim: m.autoTrim, turb: this.turb });
  }
}

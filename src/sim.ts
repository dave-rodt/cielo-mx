import * as Cesium from 'cesium';
import { FlightModel, type ControlInput } from './flight/model';
import { C172, type AircraftConfig } from './flight/aircraft';
import { Autopilot } from './flight/autopilot';
import { rateLanding, type LandingResult } from './flight/landing';
import { isa } from './flight/atmosphere';
import { clamp, eulerFromQ, qNlerp, type Q } from './flight/math';
import { windAt } from './weather/wind';
import { AircraftView, bodyFrame } from './globe/aircraftView';
import { CockpitView } from './globe/cockpit';
import { AircraftModel, gaugeValues } from './globe/aircraftModel';
import { AircraftFx } from './globe/aircraftFx';
import { GlassCockpit } from './globe/glass';
import { findIls } from './flight/ils';
import { beforeFrame, terrainState, type SpawnPose } from './globe/globe';
import { groundAt, tilesReady } from './globe/tiles';
import { AIRPORTS } from './data/airports';
import { distanceKm } from './globe/geo';
import type { Controls } from './ui/controls';
import type { Hud } from './ui/hud';
import { look } from './ui/look';
import { sound } from './audio/sound';
import type { Weather, Conditions } from './weather/weather';
import { Gusts, estimateTurbulence, type TurbResult } from './weather/turbulence';

const STEP = 1 / 60, KT = 1 / 1.94384, FT = 0.3048, D = Math.PI / 180;
// Chase camera lag: its attitude eases toward the aircraft's with this time constant (s), so bumps and quick rolls show on the
// aircraft first and the horizon follows smoothly. Taste value; 0 = rigid camera.
const CHASE_LAG_S = 0.3;
// Scratch vectors for the camera math (no new objects per frame).
const V = () => new Cesium.Cartesian3();
const sDir = V(), sUp = V(), sRight = V(), sTmp = V(), sTmp2 = V(), sDst = V(), sOutDir = V(), sOutUp = V();
export type Cam = 'chase' | 'cockpit' | 'orbit' | 'tower';
const CAMS: Cam[] = ['chase', 'cockpit', 'orbit', 'tower'];

export type FlightEvent = { kind: 'landing'; result: LandingResult } | { kind: 'crash'; why: string };

// Connects the flight model to Cesium: fixed-step physics, aircraft model, autopilot, sounds, cameras, HUD.
export class Sim {
  model = new FlightModel(C172);
  ap = new Autopilot();
  private inp: ControlInput = { elev: 0, ail: 0, rud: 0, throttle: 0, brake: 0 }; // last input the flight model got
  running = false; paused = false; cam: Cam = 'chase';
  camOverride = false; // true while something else (following a real flight, the window seat) controls the camera
  bodyColor = '#f2f4f7';
  // Called before each physics step (Fly Alongside moves the autopilot targets here).
  beforeStep: ((m: FlightModel, ap: Autopilot) => void) | null = null;
  onRestart: () => void = () => {};
  onExit: () => void = () => {};
  // Called when flying or the cockpit view starts or stops (labels change with it, see globe.setLabelMode).
  onView: (flying: boolean, cockpit: boolean) => void = () => {};
  private viewKey = '';
  onEvent: (e: FlightEvent) => void = () => {};
  hudExtra: (() => string) | undefined; // more HUD lines (destination, Fly Alongside)
  message = ''; private messageUntil = 0; // short notice shown in the HUD (landing rating, autopilot off)
  // Trip numbers for the logbook.
  trip = { airborneS: 0, maxAltFt: 0, from: '', distKm: 0 };
  private view: AircraftView | AircraftModel | null = null; private fx: AircraftFx | null = null;
  sunElevDeg = 45; // set by main from the weather effects (lights glow more at night)
  bodyMatrix = new Cesium.Matrix4(); // aircraft body frame to world, as last drawn
  get inCockpit() { return this.running && !this.camOverride && this.cam === 'cockpit'; }
  destIcao = () => ''; // the destination airport, for the navigation display
  private glass: GlassCockpit | null = null; // the A320's live screens, built on first use
  private cockpit: CockpitView | null = null; // built on first use of the cockpit camera, per aircraft
  private last = performance.now(); private acc = 0; private groundH = NaN;
  private pos = new Cesium.Cartesian3(); private carto = new Cesium.Cartographic();
  // State before the last physics step. Each frame draws a blend of it and the current state (physics runs at a fixed 60 Hz,
  // frames do not), so motion stays even when a frame gets 0 or 2 physics steps.
  private prev = { lat: 0, lon: 0, h: 0, q: [1, 0, 0, 0] as Q };
  private camQ: Q | null = null; // chase camera attitude (lags the aircraft's), null = snap on the next frame
  private frameDt = 0;
  private head: [number, number, number] = [0, 0, 0]; private eyeTmp: [number, number, number] = [0, 0, 0]; // cockpit head offset (m, body axes)
  private orbit: Cesium.Entity | null = null;
  private tower: Cesium.Cartesian3 | null = null;
  private apThr = -1; // throttle the autothrottle set last; a different value means the pilot moved the throttle
  private landedAt = -1e9; // airborne seconds at the last rated touchdown
  private wasCrashed = false; private rumbleAt = 0;

  private gusts = new Gusts();
  private shakeGen = new Gusts(Math.random, 0.15);
  private buffetGen = new Gusts(Math.random, 0.04); // faster shake for the stall buffet
  private bump = 0;
  turb: TurbResult = { edr: 0, level: 'none', parts: [], sigmaH: 0 };
  realTurb: { edr: number; name: string } | null = null; // bumps seen in the real flight's data (Fly Alongside)
  private relief = 0; private reliefAt = 0;
  private cond: Conditions | null = null;

  constructor(private viewer: Cesium.Viewer, private controls: Controls, private hud: Hud, private weather: Weather) {
    beforeFrame.addEventListener(() => this.tick());
    const a = controls.actions;
    a.gear = () => { const m = this.model, was = m.gearDown; m.toggleGear(); if (m.gearDown !== was) sound.gear(); };
    a.flapsDown = () => { const m = this.model, i = m.flapIdx; m.setFlaps(i + 1); if (m.flapIdx !== i) sound.flaps(); };
    a.flapsUp = () => { const m = this.model, i = m.flapIdx; m.setFlaps(i - 1); if (m.flapIdx !== i) sound.flaps(); };
    a.camera = () => this.setCam(CAMS[(CAMS.indexOf(this.cam) + 1) % CAMS.length]);
    a.pause = () => { this.paused = !this.paused; };
    a.trim = () => { this.model.autoTrim = !this.model.autoTrim; };
    a.restart = () => this.onRestart();
    a.exit = () => { this.stop(); this.onExit(); };
    a.mute = () => this.say(sound.toggleMute() ? 'Sound off' : 'Sound on');
    a.ap = () => this.toggleAp();
    a.app = () => this.toggleApproach();
    a.hdgLeft = () => this.apNudge('hdg', -5 * D); a.hdgRight = () => this.apNudge('hdg', 5 * D);
    a.altUp = () => this.apNudge('alt', 500 * FT); a.altDown = () => this.apNudge('alt', -500 * FT);
    a.spdUp = () => this.apNudge('spd', 5 * KT); a.spdDown = () => this.apNudge('spd', -5 * KT);
  }

  get cfg() { return this.model.cfg; }
  get frameTime() { return this.paused ? 0 : this.frameDt; }

  // Start in the air at a given place, heading and true airspeed (Fly Alongside). Gear and flaps up.
  startInAir(p: { lat: number; lon: number; h: number; headingDeg: number; tasMps: number; gammaRad: number; mslOffset: number }) {
    const m = this.model;
    this.groundH = NaN;
    m.place({ lat: p.lat * D, lon: p.lon * D, h: p.h, psi: p.headingDeg * D, mslOffset: p.mslOffset, onGround: false, tasMps: p.tasMps, gammaRad: p.gammaRad, gearDown: false, flapIdx: 0 });
    this.begin('');
  }

  // Change aircraft. Takes effect at the next spawn.
  setAircraft(cfg: AircraftConfig) {
    if (cfg === this.model.cfg) return;
    this.stop(); this.view?.destroy(); this.view = null; this.fx?.destroy(); this.fx = null; this.cockpit?.destroy(); this.cockpit = null;
    this.model = new FlightModel(cfg); this.ap.off();
  }
  setBodyColor(c: string) { this.bodyColor = c; this.view?.destroy(); this.view = null; if (this.running) this.makeView(); }
  // Fighters: the fuselage slice around the seat is cut out of the exterior so the cockpit (globe/cockpit.ts) shows inside it.
  private makeView() {
    const x = this.cfg.view.eye[0];
    this.view = this.cfg.model ? new AircraftModel(this.viewer.scene, this.cfg.model)
      : new AircraftView(this.viewer.scene, this.cfg.shape, this.cfg.gear.wheels, this.bodyColor, false, this.cfg.prop ? [x - 0.7, x + 0.85] : undefined);
    this.fx?.destroy();
    // Tyre smoke puff size: ESTIMATED, about 3 m for a light aircraft to 6 m for an airliner.
    this.fx = new AircraftFx(this.viewer.scene, this.cfg.lights, this.cfg.gear.wheels, 2.5 + this.cfg.massKg / 18000);
  }

  say(msg: string, secs = 6) { this.message = msg; this.messageUntil = performance.now() + secs * 1000; }

  toggleAp() {
    const m = this.model;
    if (!this.cfg.autopilot) { this.say(`${this.cfg.short} has no autopilot`); return; }
    if (this.ap.on) { this.apDisconnect('Autopilot off'); return; }
    if (m.onGround || !this.running) { this.say('Autopilot: airborne only'); return; }
    this.ap.engage(m); this.apThr = -1; this.say('Autopilot on: holding heading, altitude and speed', 4);
  }
  apDisconnect(why: string) { this.ap.off(); this.apThr = -1; sound.chime(); this.say(why, 4); }
  // ILS-style approach to the runway ahead. With an autopilot it flies it (the A320 also lands); without one it shows the needles.
  toggleApproach() {
    const m = this.model, ap = this.ap;
    if (!this.running || m.onGround) { this.say('ILS: airborne only'); return; }
    if (ap.ils) { ap.ils = null; if (ap.app) this.apDisconnect('Approach and autopilot off'); else this.say('ILS off', 3); return; }
    const i = findIls(m.lat / D, m.lon / D, eulerFromQ(m.q).psi / D, AIRPORTS);
    if (!i) { this.say('ILS: no runway ahead. Point at one, within 25 NM and 35° of its centerline'); return; }
    ap.ils = i;
    // Away from the airport of the start, tie the threshold's height to the terrain the wheels will meet.
    if (i.icao !== this.trip.from && !tilesReady() && terrainState === 'ready') void Cesium.sampleTerrainMostDetailed(this.viewer.scene.terrainProvider, [Cesium.Cartographic.fromDegrees(i.lon, i.lat)])
      .then(([c]) => { if (c.height !== undefined) i.elevM = c.height + m.mslOffset; }).catch(() => { /* keep the airport data's height */ });
    if (this.cfg.autopilot) { ap.approach(m, i); this.apThr = -1; }
    this.say(`ILS (estimated) ${i.icao} runway ${i.id}${this.cfg.autoland ? ': autoland armed. Gear down, flaps FULL' : this.cfg.autopilot ? ': autopilot flies it to 200 ft' : ': follow the magenta diamonds'}`, 8);
  }
  private apNudge(k: 'hdg' | 'alt' | 'spd', d: number) { if (this.ap.app) return; if (this.ap[k] !== null) this.ap[k] = this.ap[k]! + d; }

  start(p: SpawnPose, fromIcao = '') {
    const m = this.model, cfg = this.cfg, g = p.groundH;
    this.realTurb = null;
    const lat = Cesium.Math.toRadians(p.lat), lon = Cesium.Math.toRadians(p.lon), psi = Cesium.Math.toRadians(p.headingDeg);
    // Dataset elevations are above sea level; Cesium heights are above the ellipsoid. Their difference at the runway
    // gives the offset used for altitude and air density (estimated, treated as constant over the flight).
    const mslOffset = p.datasetElevM - g;
    this.groundH = g;
    if (p.kind === 'ground') {
      m.place({ lat, lon, h: g + cfg.gear.cgHeightM - 0.02, psi, mslOffset, onGround: true, flapIdx: Math.min(1, cfg.flaps.length - 1), throttle: 0 });
    } else {
      const h = g + p.upM;
      const sigma = isa(h + mslOffset).sigma;
      m.place({ lat, lon, h, psi, mslOffset, onGround: false, tasMps: cfg.vappKt * KT / Math.sqrt(sigma), gammaRad: -3 * D, gearDown: true, flapIdx: cfg.flaps.length - 1 });
    }
    this.begin(fromIcao);
  }

  private begin(fromIcao: string) {
    const m = this.model;
    this.controls.setThrottle(m.throttle);
    this.controls.state.elev = this.controls.state.ail = this.controls.state.rud = 0;
    if (!this.view) this.makeView();
    this.ap.off(); this.ap.ils = null; this.apThr = -1; this.wasCrashed = false; this.message = '';
    this.landedAt = -1e9;
    this.trip = { airborneS: 0, maxAltFt: 0, from: fromIcao, distKm: 0 };
    this.running = true; this.paused = false; this.acc = 0; this.last = performance.now();
    this.savePrev(); this.camQ = null;
    this.hud.show(true);
    this.setCam(this.cam);
  }

  stop() {
    this.running = false; this.view?.destroy(); this.view = null; this.fx?.destroy(); this.fx = null; this.ap.off(); this.cockpit?.update(Cesium.Matrix4.IDENTITY, false, this.model, this.ap);
    this.glass?.destroy(); this.glass = null;
    this.viewer.trackedEntity = undefined;
    this.viewer.scene.screenSpaceCameraController.enableInputs = true;
    this.resetFov();
    this.hud.show(false);
    this.viewKey = ''; this.onView(false, false);
  }

  // Also the near clipping plane: 5 cm in the cockpit (its parts are under 1 m from the eye), Cesium's default 1 m elsewhere.
  // The cockpit view is wider (80° across, taste value) so the panel and the view out both fit, as in most simulators.
  private resetFov() {
    const f = this.viewer.camera.frustum, ck = this.running && this.cam === 'cockpit' && !this.camOverride;
    if (f instanceof Cesium.PerspectiveFrustum) { f.fov = Cesium.Math.toRadians(ck ? 80 : 60); f.near = ck ? 0.05 : 1; }
  }

  setCam(c: Cam) {
    this.cam = c; this.camQ = null; this.tower = null; look.reset(); look.active = c === 'cockpit';
    this.resetFov();
    this.viewer.scene.screenSpaceCameraController.enableInputs = c === 'orbit';
    if (c === 'orbit') {
      const k = this.cfg.shape.len / 15.6; // the orbit view starts farther back for bigger aircraft
      this.orbit ??= this.viewer.entities.add({ position: new Cesium.CallbackPositionProperty(() => this.pos, false), point: { pixelSize: 1, color: Cesium.Color.TRANSPARENT } });
      this.orbit.viewFrom = new Cesium.ConstantProperty(new Cesium.Cartesian3(-45 * k, 0, 14 * k));
      this.viewer.trackedEntity = this.orbit;
    } else {
      this.viewer.trackedEntity = undefined;
      this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
  }

  private tick() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now; this.frameDt = dt;
    if (!this.running) { sound.update(this.soundState(), dt); return; }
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
    sound.update(this.soundState(), dt);
    // Turbulence and buffet felt through the controller (where the browser supports rumble).
    if (this.bump > 0.25 && now - this.rumbleAt > 250) { this.controls.rumble(this.bump * 0.6, this.bump, 200); this.rumbleAt = now; }
  }

  private soundState() {
    const m = this.model, o = m.out;
    return { engine: this.cfg.prop ? 'prop' as const : 'jet' as const, spool: m.thrustFrac, cylinders: this.cfg.cylinders ?? 0, ias: o.ias,
      onGround: m.onGround, groundSpeed: o.groundSpeed, stall: o.stall, bump: this.bump, paused: this.paused, running: this.running && !m.crashed };
  }

  private savePrev() { const m = this.model, p = this.prev; p.lat = m.lat; p.lon = m.lon; p.h = m.h; p.q = m.q; }

  private step(pilot: ReturnType<Controls['update']>) {
    const m = this.model, c = this.carto, ap = this.ap;
    this.savePrev();
    c.longitude = m.lon; c.latitude = m.lat;
    // Without terrain the ground is the smooth globe, height 0 everywhere (coarse tiles would read it lower while they load).
    const g = terrainState === 'failed' ? 0 : groundAt(this.viewer.scene, c);
    // Terrain tiles change detail as the camera moves. Near the ground, limit how fast the ground height may change so it never
    // pops under the wheels. High above it, let it catch up fast: a coarse tile can read tens of km low (its flat face cuts under
    // the curved Earth), and at 0.2 m per step that would take an hour to correct after an in-air start.
    if (g !== undefined) {
      const agl = m.h - this.groundH, lim = Number.isFinite(agl) ? clamp(agl * 0.02, 0.2, 500) : Infinity;
      this.groundH = Number.isNaN(this.groundH) ? g : this.groundH + clamp(g - this.groundH, -lim, lim);
    }
    const cd = this.cond!, mean = windAt(cd.profile, m.h + m.mslOffset);
    this.gusts.tau = clamp(150 / Math.max(30, m.out.tas), 0.5, 4); // correlation length about 150 m
    const gv = this.gusts.step(STEP, this.turb.sigmaH);

    // Autopilot. Moving the stick takes over (like pressing the disconnect button). Moving the throttle cancels the speed hold.
    let inp = pilot;
    if (ap.on) {
      if (Math.abs(pilot.elev) > 0.25 || Math.abs(pilot.ail) > 0.25) this.apDisconnect('Autopilot off (pilot input)');
      else if (this.apThr >= 0 && Math.abs(pilot.throttle - this.apThr) > 0.02 && ap.spd !== null) { ap.spd = null; this.say('Speed hold off (throttle moved)', 3); }
    }
    this.beforeStep?.(m, ap);
    if (ap.on) {
      const o = ap.update(m, STEP);
      if (!ap.on) this.apDisconnect(ap.note || 'Autopilot off'); else if (ap.note) this.say(ap.note, 5);
      ap.note = '';
      inp = { ...pilot, rud: o.rud ?? pilot.rud, brake: Math.max(pilot.brake, o.brake ?? 0), elev: o.elev ?? pilot.elev, ail: o.ail ?? pilot.ail, throttle: o.throttle ?? pilot.throttle };
      if (o.throttle !== undefined) { this.controls.setThrottle(o.throttle); this.apThr = o.throttle; }
    }

    const wasGround = m.onGround, sink = m.vel[2], lat0 = m.lat, lon0 = m.lon;
    this.inp = inp;
    m.step(STEP, inp, { groundH: this.groundH, wind: [mean[0] + gv[0], mean[1] + gv[1], gv[2]], dT: cd.dT, qnhHpa: cd.qnhHpa });

    // Trip numbers, touchdown and crash events.
    const t = this.trip;
    if (!m.onGround) { t.airborneS += STEP; t.maxAltFt = Math.max(t.maxAltFt, (m.h + m.mslOffset) / FT); }
    t.distKm += distanceKm(lat0 / D, lon0 / D, m.lat / D, m.lon / D);
    if (m.crashed && !this.wasCrashed) { this.wasCrashed = true; sound.crash(); this.controls.rumble(1, 1, 600); this.onEvent({ kind: 'crash', why: m.crashed }); }
    if (!wasGround && m.onGround && !m.crashed && t.airborneS > 5 && t.airborneS - this.landedAt > 3) { // a skip of under 3 s is the same landing
      this.landedAt = t.airborneS;
      sound.touchdown(sink); this.controls.rumble(Math.min(1, sink / 3), 0.4, 200);
      this.fx?.touchdown(bodyFrame(m.lat, m.lon, m.h, m.q).matrix, performance.now() / 1000, clamp(m.out.groundSpeed / 60, 0.3, 1), clamp((this.sunElevDeg + 6) / 12, 0, 1));
      const e = eulerFromQ(m.q);
      const res = rateLanding({ lat: m.lat / D, lon: m.lon / D, trackDeg: (Math.atan2(m.vel[1], m.vel[0]) / D + 360) % 360, sinkMps: sink, bankDeg: e.phi / D }, AIRPORTS);
      const where = res.runway ? `${res.runway.airport} ${res.runway.id}, ${res.runway.pastThresholdM} m past the threshold, ${Math.abs(res.runway.offCenterM)} m ${res.runway.offCenterM >= 0 ? 'right' : 'left'} of center` : 'off a runway';
      this.say(`Landing: ${res.grade}, ${res.fpm} fpm, score ${res.score}/100 (${where})`, 12);
      this.onEvent({ kind: 'landing', result: res });
    }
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
    const alt = m.h + m.mslOffset, w = windAt(cd.profile, alt);
    this.turb = estimateTurbulence({
      aglM: Number.isFinite(m.out.aglM) ? m.out.aglM : 0, altMsl: alt, surfaceWindMs: cd.surfaceWindMs, gustMs: cd.gustMs, profile: cd.profile,
      capeJkg: cd.capeJkg, cloudPct: cd.cloudPct, cb: cd.cb, reliefM: this.relief, windAtAltMs: Math.hypot(w[0], w[1]),
      pirep: this.weather.pirepNear(m.lat / D, m.lon / D, alt), override: cd.turbOverride, real: this.realTurb,
    });
  }

  // Camera shake from turbulence and from the stall buffet: small random rotation of the view. Calm air = none.
  // The buffet is a warning cue (a real wing shakes as the airflow starts to separate). It starts at 85% of the stall angle
  // of attack and is full at the stall; its strength is a taste value, not modeled aerodynamics. Writes into scratch vectors.
  shakeView(dir: Cesium.Cartesian3, up: Cesium.Cartesian3, gain: number) {
    const C = Cesium.Cartesian3, m = this.model, o = m.out;
    const turb = clamp(this.turb.edr / 0.5, 0, 1.2) * (m.onGround ? 0.2 : 1);
    const buffet = m.onGround || o.aStall <= 0 ? 0 : clamp((o.alpha - 0.85 * o.aStall) / (0.15 * o.aStall), 0, 1);
    if (turb + buffet < 0.01) { this.bump = 0; return { dir, up }; }
    const dt = this.paused ? 0 : this.frameDt, s = this.shakeGen.step(dt, 1), b = this.buffetGen.step(dt, 1);
    this.bump = Math.min(1, Math.hypot(s[0], s[1], s[2]) * turb * 0.6 + buffet * 0.5);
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
    Cesium.Cartesian3.clone(f.pos, this.pos); Cesium.Matrix4.clone(f.matrix, this.bodyMatrix);
    // From the cockpit the WWII fighters keep their nose and wings in view; the jets' cabin hides the airframe.
    const inCockpit = !this.camOverride && this.cam === 'cockpit';
    if (this.viewKey !== `t${inCockpit}`) { this.viewKey = `t${inCockpit}`; this.onView(true, inCockpit); }
    const ownCockpit = !!this.cfg.model?.interior; // a 3D model with its own cockpit: the camera sits inside it
    const vis = !inCockpit || !!this.cfg.prop || ownCockpit;
    if (this.view instanceof AircraftModel) this.view.update(f.matrix, m.gearDown, vis, inCockpit, gaugeValues(m, this.inp, this.ap.hdg, this.gaugeEnv()));
    else this.view?.update(f.matrix, m.gearDown, vis, inCockpit);
    const agl = m.out.aglM, fast = m.out.groundSpeed > 15;
    this.fx?.update(f.matrix, performance.now() / 1000, { night: clamp((6 - this.sunElevDeg) / 12, 0, 1), visible: vis && this.running, cockpit: inCockpit,
      strobes: !m.onGround || fast, landing: m.gearDown && (m.onGround ? fast : !(agl > 762)) });
    if (inCockpit && this.cfg.id === 'a320') this.glass ??= new GlassCockpit(this.viewer.scene);
    this.glass?.update(f.matrix, inCockpit && this.cfg.id === 'a320', m, this.ap, () => { const g = this.gaugeEnv(); return { oatC: g.oatC, utcSec: g.utcSec, dest: this.destIcao() }; });
    if (inCockpit && !ownCockpit) this.cockpit ??= new CockpitView(this.viewer.scene, this.cfg);
    this.cockpit?.update(f.matrix, inCockpit, m, this.ap);
    const C = Cesium.Cartesian3, cam = this.viewer.camera;
    if (this.camOverride) { /* the camera belongs to someone else */ }
    else if (this.cam === 'chase') {
      // The camera's attitude lags the aircraft's (CHASE_LAG_S). The camera sits at a fixed offset in that lagging frame,
      // so the aircraft stays put on screen while the horizon catches up.
      this.camQ = this.camQ ? qNlerp(this.camQ, q, 1 - Math.exp(-this.frameDt / CHASE_LAG_S)) : q;
      f = bodyFrame(lat, lon, h, this.camQ);
      // Tilted down 5 degrees so the aircraft sits in the lower middle of the screen.
      const t = 0.09, c = Math.cos(t), s = Math.sin(t);
      const dir = C.fromElements(f.ex.x * c + f.ez.x * s, f.ex.y * c + f.ez.y * s, f.ex.z * c + f.ez.z * s, sDir);
      const up = C.fromElements(-f.ez.x * c + f.ex.x * s, -f.ez.y * c + f.ex.y * s, -f.ez.z * c + f.ex.z * s, sUp);
      const sh = this.shakeView(dir, up, 1);
      cam.setView({ destination: f.at(this.cfg.view.chase, sDst), orientation: { direction: sh.dir, up: sh.up } });
    }
    else if (this.cam === 'cockpit') {
      // Looking 7° down by default (taste value), so the instrument panel shows under the view ahead.
      const c8 = Math.cos(7 * D), s8 = Math.sin(7 * D);
      const d0 = C.fromElements(f.ex.x * c8 + f.ez.x * s8, f.ex.y * c8 + f.ez.y * s8, f.ex.z * c8 + f.ez.z * s8, sDir);
      const u0 = C.fromElements(-f.ez.x * c8 + f.ex.x * s8, -f.ez.y * c8 + f.ex.y * s8, -f.ez.z * c8 + f.ex.z * s8, sUp);
      const v = look.apply(d0, u0), sh = this.shakeView(v.dir, v.up, 1.6);
      // Head motion: the head sinks under positive G and leans against sideways force, eased over about 0.12 s.
      // Amounts are taste values (2.5 cm per extra g down, 15 cm per sideways g), clamped to a few centimeters.
      const o = m.out, k = 1 - Math.exp(-this.frameTime / 0.12), hd = this.head;
      hd[1] += (clamp(-0.15 * o.ny, -0.06, 0.06) - hd[1]) * k; hd[2] += (clamp(0.025 * (o.nz - 1), -0.05, 0.1) - hd[2]) * k;
      const e = this.cfg.view.eye, eye = this.eyeTmp; eye[0] = e[0]; eye[1] = e[1] + hd[1]; eye[2] = e[2] + hd[2];
      cam.setView({ destination: f.at(eye, sDst), orientation: { direction: sh.dir, up: sh.up } });
    }
    else if (this.cam === 'tower') this.towerView();
    const msg = performance.now() < this.messageUntil ? this.message : '';
    this.hud.update(m, { pfd: !inCockpit, cockpit: inCockpit, qnhHpa: this.cond?.qnhHpa ?? 1013.25, visM: this.cond?.visM, camera: this.cam, paused: this.paused, autoTrim: m.autoTrim, turb: this.turb, ap: this.ap, msg, extra: this.hudExtra });
  }

  // Outside air temperature and local solar time (the same "local" as the time-of-day setting: UTC + longitude / 15 h).
  private gaugeEnv() {
    const m = this.model, d = Cesium.JulianDate.toDate(this.viewer.clock.currentTime);
    const utc = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
    return { oatC: isa(m.h + m.mslOffset, this.cond?.dT ?? 0).T - 273.15, utcSec: utc, localSec: ((utc + m.lon * 180 / Math.PI * 240) % 86400 + 86400) % 86400 };
  }

  // Tower view: from 40 m above the nearest airport, looking at the aircraft, zooming in as it gets farther away.
  private towerView() {
    const C = Cesium.Cartesian3, cam = this.viewer.camera;
    if (!this.tower) {
      const m = this.model; let best = AIRPORTS[0], bd = Infinity;
      for (const a of AIRPORTS) { const d = distanceKm(m.lat / D, m.lon / D, a.lat, a.lon); if (d < bd) { bd = d; best = a; } }
      const c = Cesium.Cartographic.fromDegrees(best.lon, best.lat), g = this.viewer.scene.globe.getHeight(c) ?? best.elevM;
      this.tower = C.fromDegrees(best.lon, best.lat, g + 40);
    }
    const dir = C.normalize(C.subtract(this.pos, this.tower, sDir), sDir), dist = C.distance(this.pos, this.tower);
    const upW = C.normalize(this.tower, sUp), right = C.normalize(C.cross(dir, upW, sRight), sRight), up = C.cross(right, dir, sTmp);
    const f = cam.frustum;
    if (f instanceof Cesium.PerspectiveFrustum) f.fov = clamp(2 * Math.atan(this.cfg.shape.len * 4 / Math.max(1, dist)), 2 * D, 60 * D);
    cam.setView({ destination: this.tower, orientation: { direction: dir, up } });
  }
}

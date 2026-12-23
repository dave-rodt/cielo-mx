import * as Cesium from 'cesium';
import { A320 } from '../flight/aircraft';
import { clamp, eulerFromQ, qFromEuler } from '../flight/math';
import { AircraftView, bodyFrame } from '../globe/aircraftView';
import { beforeFrame, groundHeight, LABEL_FILL } from '../globe/globe';
import { destination, distanceKm } from '../globe/geo';
import { AIRPORTS } from '../data/airports';
import { fetchCallsign, type Traffic } from '../traffic/traffic';
import type { Aircraft } from '../traffic/normalize';
import type { Sim } from '../sim';
import { look } from '../ui/look';
import { levelOf, type TurbLevel } from '../weather/turbulence';
import type { Seat } from './link';
import { buildProfile, takeoffUtc, tzFor, type Airfield, type Profile } from './estimate';

const D = Math.PI / 180, G = 9.80665, FT = 0.3048, KT = 0.514444;
export type Slot = 'right' | 'left' | 'behind' | 'above';
// Slot offsets from the real flight, in its own frame: meters ahead, right, up. 100 m off the wing as the brief asks.
export const SLOTS: Record<Slot, [number, number, number]> = { right: [0, 100, 0], left: [0, -100, 0], behind: [-180, 0, 15], above: [-60, 0, 60] };
export const IN_SLOT_M = 40; // counts as "in position" within this distance (taste value for the score)

// Where a passenger seat is inside an A320neo, body frame (x forward from the center of gravity, y right, z down), meters.
// ESTIMATED: row 1 starts about 7 m behind the nose (the forward door is 5.02 m from the nose, Airbus AC figure 2-7-0) and rows
// are 0.74 m apart (Volaris seat pitch 28-30 in, https://seat.guru/airlines/Volaris/Volaris_Airbus_A320neo); x = 0 is mid-length,
// as in the placeholder model. Window seats sit 1.6 m from the centerline; eye 0.25 m above it.
export function seatPosition(s: Seat, lengthM = 37.57): [number, number, number] {
  const fromNose = 7.0 + (s.row - 1) * 0.74, x = lengthM / 2 - fromNose;
  const y = s.window === 'left' ? -1.6 : s.window === 'right' ? 1.6 : ({ B: -1.1, C: -0.6, D: 0.6, E: 1.1 } as Record<string, number>)[s.letter] ?? 0;
  return [x, y, -0.25];
}

// Turbulence ESTIMATED from the real flight's data: how much its reported vertical rate jumps around in level flight.
// Reports come every 20 s, so this sees only sustained bumps; labels follow the same EDR scale as the weather model.
// Spread of vertical rate (standard deviation, fpm) to EDR: 150 fpm -> 0.1 (light), 450 -> 0.3 (moderate), 750 -> 0.5. Taste values.
export function turbFromVs(vsFpm: number[]): number {
  if (vsFpm.length < 4) return 0;
  const mean = vsFpm.reduce((a, b) => a + b, 0) / vsFpm.length;
  if (Math.abs(mean) > 1200) return 0; // climbing or descending on purpose
  const sd = Math.sqrt(vsFpm.reduce((a, b) => a + (b - mean) ** 2, 0) / (vsFpm.length - 1));
  return clamp((sd - 0) / 1500, 0, 0.7);
}

// Where the follower should be, and the autopilot targets that get it there. Pure, for the tests.
// leader: position (deg, ellipsoid m), track (deg), ground speed and vertical speed (m/s). me: the same for the follower.
export function formationTargets(leader: { lat: number; lon: number; h: number; track: number; gs: number },
  me: { lat: number; lon: number; h: number; track: number; gs: number; ias: number; heading: number }, off: [number, number, number]) {
  const t = leader.track * D;
  // Error: where the slot is minus where I am, in the leader's frame (ahead, right).
  const [sLat, sLon] = destination(...destination(leader.lat, leader.lon, leader.track, off[0]), (leader.track + 90) % 360, off[1]);
  const dN = (sLat - me.lat) * D * 6371000, dE = (sLon - me.lon) * D * 6371000 * Math.cos(me.lat * D);
  const ahead = dN * Math.cos(t) + dE * Math.sin(t), right = -dN * Math.sin(t) + dE * Math.cos(t);
  const up = leader.h + off[2] - me.h;
  // Speed: close the along-track gap at up to 20 m/s. Track: aim up to 25 degrees toward the slot line. Gains are ESTIMATED.
  const gsCmd = Math.max(40, leader.gs + clamp(0.06 * ahead, -20, 20));
  const trackCmd = leader.track + clamp(right * 0.15, -25, 25);
  const crab = ((me.heading - me.track + 540) % 360) - 180; // wind correction the follower already flies
  return { ahead, right, up, dist: Math.hypot(ahead, right, up), iasCmd: me.ias * gsCmd / Math.max(30, me.gs), hdgCmd: (trackCmd + crab + 360) % 360, hCmd: leader.h + off[2] };
}

// Route file fields used (sample: https://vrs-standing-data.adsb.lol/routes/VO/VOI1407.json).
interface RouteFile { airport_codes?: string; _airports?: { icao: string; lat: number; lon: number; alt_meters: number }[] }
const EST_HEX = '~est'; // not a real ICAO address (those are 6 hex digits)

export interface Summary { callsign: string; route: string; minutes: number; maxAltFt: number; worstTurb: TurbLevel; inSlotPct: number }

// Fly Alongside: find the real flight, draw it as an A320neo, put the follower 100 m off its wing, hold formation, window seat view.
export class Alongside {
  state: 'idle' | 'searching' | 'waiting' | 'flying' | 'arrived' = 'idle';
  status = ''; callsign = ''; route = ''; hex = '';
  slot: Slot = 'right'; hold = true; seat: Seat | null = null; window = false;
  summary: Summary | null = null; logged = false;
  err = { ahead: 0, right: 0, up: 0 }; // last formation error, meters (for the readout and checks)
  onChange: () => void = () => {};
  // Set by main: switch the player's aircraft when the real flight is too fast for it (a C172 at 450 kt shows OVERSPEED at once).
  pickAircraft: (leaderGsMs: number) => void = () => {};
  private view: AircraftView | null = null;
  // Marker on the real flight: a gold ring (drawn over everything, so it shows through the cockpit and in haze) and a label with the
  // distance. The ring hides inside 150 m so it does not cover the plane you are flying beside.
  private ring: Cesium.PointPrimitive | null = null; private tag: Cesium.Label | null = null;
  private rings: Cesium.PointPrimitiveCollection; private tags: Cesium.LabelCollection; private mk = new Cesium.Cartesian3();
  private tries: string[] = []; private retry = 0;
  private lastTrack = NaN; private lastTrackT = 0; private roll = 0;
  private vsHist: number[] = []; private lastFetched = 0;
  private stats = { t0: 0, maxAltFt: 0, worst: 0, inSlot: 0, held: 0, wasAirborne: false };
  private realEdr = 0; private statusAt = 0;
  // Estimated flight (no live data yet): flown from the takeoff time the person typed along the scheduled route, until a receiver hears it.
  takeoff = ''; estimated = false;
  private est: { prof: Profile; t0: number; dep: Airfield; arr: Airfield; zone: string } | null = null; private estAt = 0;
  private routeFor: { cs: string; dep: Airfield; arr: Airfield } | null = null;

  constructor(private viewer: Cesium.Viewer, private traffic: Traffic, private sim: Sim) {
    this.rings = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
    this.tags = viewer.scene.primitives.add(new Cesium.LabelCollection({ scene: viewer.scene }));
    beforeFrame.addEventListener(() => this.frame());
  }

  // known: the flight's latest data when it was picked from the traffic list (no lookup needed).
  // takeoff: "14:05" local at the departure airport, or '' (then only live data is used).
  async start(callsigns: string[], seat: Seat | null, known?: Aircraft, takeoff = '') {
    this.stop();
    this.tries = callsigns; this.seat = seat; this.callsign = callsigns[0]; this.takeoff = takeoff;
    this.state = 'searching'; this.status = `Looking for ${callsigns.join(' or ')}…`; this.onChange();
    if (known && !known.onGround) { await this.begin(known); return; }
    await this.search();
  }

  stop() {
    clearTimeout(this.retry);
    if (this.hex) { this.traffic.hidden.delete(this.hex); if (this.traffic.anchor === this.hex) this.traffic.anchor = null; }
    this.view?.destroy(); this.view = null; this.rings.removeAll(); this.tags.removeAll(); this.ring = this.tag = null;
    if (this.sim.beforeStep === this.formationStep) this.sim.beforeStep = null;
    this.sim.camOverride = false; this.window = false; look.active = this.sim.cam === 'cockpit';
    this.sim.realTurb = null;
    this.traffic.drop(EST_HEX); this.traffic.hidden.delete(EST_HEX); this.est = null; this.estimated = false;
    this.state = 'idle'; this.hex = ''; this.status = ''; this.onChange();
  }

  private looking = () => this.state === 'searching' || this.state === 'waiting' || (this.state === 'flying' && this.estimated);
  private async search() {
    for (const cs of this.tries) {
      let found: Aircraft[] = [];
      try { found = await fetchCallsign(cs); }
      catch (e) { if (!this.estimated) this.status = `Live data unavailable (${(e as Error).message}). Retrying in 60 s.`; break; }
      if (!this.looking()) return; // stopped meanwhile
      const air = found.find(a => !a.onGround), any = found[0];
      if (air) { this.callsign = cs; await this.begin(air); return; }
      if (any && !this.estimated) { this.callsign = cs; this.status = `${cs} is on the ground. Starting when it takes off (checking every 60 s).`; }
    }
    if (!this.looking()) return;
    if (this.estimated) { this.later(60_000); return; } // keep flying the estimate, look again in 60 s
    if (this.takeoff && await this.tryEstimate()) return;
    if (!this.status.includes('on the ground') && !this.est) this.status = `${this.tries.join(' / ')} is not airborne yet (or no receiver hears it). Checking every 60 s.`;
    this.state = 'waiting'; this.later(this.est ? Math.min(60_000, Math.max(1000, this.est.t0 + 15_000 - Date.now())) : 60_000);
  }
  private later(ms: number) { this.onChange(); clearTimeout(this.retry); this.retry = window.setTimeout(() => void this.search(), ms); }

  // Start the estimated flight if the takeoff time has passed (15 s after it, about 600 ft up). True when it started.
  private async tryEstimate(): Promise<boolean> {
    if (!this.est) {
      const r = this.routeFor ?? await this.findRoute();
      if (!this.looking()) return false;
      if (!r) { this.status = `No scheduled route for ${this.tries.join(' / ')}, so its position cannot be estimated. Waiting for live data (checking every 60 s).`; this.takeoff = ''; return false; }
      const zone = tzFor(r.dep.icao), t0 = takeoffUtc(this.takeoff, zone, Date.now());
      if (t0 === null) { this.takeoff = ''; return false; }
      this.est = { prof: buildProfile(r.dep, r.arr), t0, dep: r.dep, arr: r.arr, zone: zone ? `${r.dep.icao} time` : 'your time' };
    }
    const e = this.est, t = (Date.now() - e.t0) / 1000;
    if (t < 15) { this.status = `${this.callsign} ${e.dep.icao} → ${e.arr.icao}: takeoff ${this.takeoff} (${e.zone}), in ${Math.max(1, Math.round(-t / 60))} min. The estimated position starts then; live data replaces it when a receiver hears the flight.`; return false; }
    if (t > e.prof.durationS) { this.status = `By the takeoff time ${this.takeoff} (${e.zone}), ${this.callsign} has landed (estimated). Check the time.`; return false; }
    this.estimated = true; this.callsign = this.routeFor!.cs;
    await this.begin(this.estAircraft());
    this.later(60_000); // keep looking for the live flight
    return true;
  }
  // Scheduled route of the first callsign that has one; the first leg if it lists several.
  private async findRoute() {
    for (const cs of this.tries) {
      const j = await this.routeFile(cs), ap = j?._airports;
      if (ap && ap.length >= 2 && [ap[0], ap[1]].every(a => Number.isFinite(a.lat) && Number.isFinite(a.lon))) {
        const f = (a: (typeof ap)[0]): Airfield => ({ icao: a.icao, lat: a.lat, lon: a.lon, elevM: Number.isFinite(a.alt_meters) ? a.alt_meters : 0 });
        return this.routeFor = { cs, dep: f(ap[0]), arr: f(ap[1]) };
      }
    }
    return null;
  }
  private estAircraft(): Aircraft {
    const e = this.est!, p = e.prof.at((Date.now() - e.t0) / 1000);
    return { hex: EST_HEX, callsign: this.callsign, reg: null, type: 'A20N', lat: p.lat, lon: p.lon, altBaroM: p.altM, altGeoM: p.onGround ? p.altM - this.traffic.mslOffset : null,
      gsMs: p.gsMs, trackDeg: p.trackDeg, vsMs: p.vsMs, onGround: p.onGround, cls: 'large', ageS: 0, source: 'estimate' };
  }

  private async begin(ac: Aircraft) {
    // Live data for a flight that was being estimated: move to the real one. The follower is moved too when the estimate was off by
    // more than 3 km (closing that in formation would take minutes); otherwise formation hold closes the gap.
    const fromEst = this.estimated && ac.hex !== EST_HEX, was = fromEst ? this.traffic.get(EST_HEX) : null;
    if (fromEst) { this.traffic.drop(EST_HEX); this.traffic.hidden.delete(EST_HEX); this.estimated = false; this.est = null; clearTimeout(this.retry); }
    this.view?.destroy(); this.view = null; this.rings.removeAll(); this.tags.removeAll(); this.ring = this.tag = null;
    this.hex = ac.hex; this.traffic.inject(ac); this.traffic.anchor = ac.hex; this.traffic.hidden.add(ac.hex);
    if (!fromEst) { this.route = ''; void this.loadRoute(this.callsign); }
    // Sea-level offset from the nearest airport (as at a runway spawn): dataset elevation minus terrain height there.
    let best = AIRPORTS[0], bd = Infinity;
    for (const a of AIRPORTS) { const d = distanceKm(ac.lat, ac.lon, a.lat, a.lon); if (d < bd) { bd = d; best = a; } }
    const g = await groundHeight(this.viewer, best.lat, best.lon, best.elevM);
    const mslOffset = best.elevM - g;
    this.traffic.mslOffset = mslOffset;
    this.traffic.snap(ac.hex); // start beside where the flight is now, not where the drawn icon is still easing from
    const L = this.traffic.get(ac.hex)!;
    const off = SLOTS[this.slot], [la, lo] = destination(...destination(L.lat, L.lon, L.track, off[0]), (L.track + 90) % 360, off[1]);
    const gapKm = was ? distanceKm(was.lat, was.lon, L.lat, L.lon) : Infinity;
    if (fromEst) this.sim.say(`Live data for ${this.callsign} found: the estimate was ${gapKm.toFixed(1)} km off.`, 8);
    this.pickAircraft(this.estimated ? 450 * KT : ac.gsMs ?? 0); // an estimated flight will reach cruise speed
    if (gapKm > 3) this.sim.startInAir({ lat: la, lon: lo, h: L.hM + off[2], headingDeg: L.track, tasMps: Math.max(70, ac.gsMs ?? 120), gammaRad: Math.atan2(ac.vsMs ?? 0, Math.max(50, ac.gsMs ?? 100)), mslOffset });
    this.view = new AircraftView(this.viewer.scene, A320.shape, A320.gear.wheels, '#ffffff', true);
    const gold = Cesium.Color.fromCssColorString('#ffd166'), noDepth = Number.POSITIVE_INFINITY;
    this.ring = this.rings.add({ pixelSize: 30, color: Cesium.Color.TRANSPARENT, outlineColor: gold, outlineWidth: 3, disableDepthTestDistance: noDepth });
    this.tag = this.tags.add({ position: Cesium.Cartesian3.ZERO, text: this.callsign, font: 'bold 26px system-ui', scale: 0.5, fillColor: LABEL_FILL, outlineColor: Cesium.Color.BLACK, outlineWidth: 6, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(0, -28), verticalOrigin: Cesium.VerticalOrigin.BOTTOM, disableDepthTestDistance: noDepth });
    if (!fromEst) { this.stats = { t0: performance.now(), maxAltFt: 0, worst: 0, inSlot: 0, held: 0, wasAirborne: true }; this.summary = null; }
    this.vsHist = []; this.lastFetched = 0;
    this.state = 'flying'; this.status = ''; this.setHold(this.hold); this.onChange();
  }

  // Scheduled route from adsb.lol's route files (VRS standing data, CORS open, checked 2026-12-08). It is the timetable route for
  // the callsign, not proof of today's flight, so it is labeled "scheduled".
  private async loadRoute(cs: string) {
    const j = await this.routeFile(cs);
    if (j?.airport_codes && /^[A-Z0-9-]+$/.test(j.airport_codes) && j.airport_codes !== 'unknown') { this.route = j.airport_codes.replace(/-/g, ' → '); this.onChange(); }
  }
  private routeFiles = new Map<string, RouteFile | null>();
  private async routeFile(cs: string): Promise<RouteFile | null> {
    if (this.routeFiles.has(cs)) return this.routeFiles.get(cs)!;
    let j: RouteFile | null = null;
    try { const r = await fetch(`https://vrs-standing-data.adsb.lol/routes/${cs.slice(0, 2)}/${cs}.json`); if (r.ok) j = await r.json() as RouteFile; } catch { /* no route: fine */ }
    this.routeFiles.set(cs, j); return j;
  }

  setSlot(s: Slot) { this.slot = s; }
  setHold(on: boolean) {
    this.hold = on;
    if (on && this.state === 'flying') { this.sim.ap.engage(this.sim.model); this.sim.ap.maxVs = 15; this.sim.beforeStep = this.formationStep; }
    else { if (this.sim.beforeStep === this.formationStep) this.sim.beforeStep = null; this.sim.ap.off(); this.sim.ap.maxVs = 9; }
  }
  setWindow(on: boolean) {
    this.window = on && this.state === 'flying';
    this.sim.camOverride = this.window; look.reset(); look.active = this.window || this.sim.cam === 'cockpit';
    if (this.window) { // detach the orbit camera if it was on, and keep Cesium's own mouse camera off (drags look around instead)
      this.viewer.trackedEntity = undefined; this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      this.viewer.scene.screenSpaceCameraController.enableInputs = false;
    } else this.sim.setCam(this.sim.cam);
  }

  // Leader pose for this moment: smoothed position from the traffic module, attitude from its motion.
  private leader() {
    const L = this.traffic.get(this.hex); if (!L) return null;
    const gs = L.ac.gsMs ?? 0, vs = L.ac.onGround ? 0 : L.ac.vsMs ?? 0, now = performance.now();
    // Bank from the turn rate (coordinated turn: tan(bank) = V x turn rate / g), smoothed.
    if (Number.isFinite(this.lastTrack) && now - this.lastTrackT > 250) {
      const rate = (((L.track - this.lastTrack + 540) % 360) - 180) * D / ((now - this.lastTrackT) / 1000);
      this.roll += (clamp(Math.atan(gs * rate / G), -0.6, 0.6) - this.roll) * 0.3;
      this.lastTrack = L.track; this.lastTrackT = now;
    } else if (!Number.isFinite(this.lastTrack)) { this.lastTrack = L.track; this.lastTrackT = now; }
    return { ...L, gs, vs, pitch: Math.atan2(vs, Math.max(gs, 30)) + (L.ac.onGround ? 0 : 0.04) };
  }

  private formationStep = () => {
    const L = this.leader(), m = this.sim.model, ap = this.sim.ap; if (!L) return;
    const hdg = eulerFromQ(m.q).psi / D;
    const f = formationTargets({ lat: L.lat, lon: L.lon, h: L.hM, track: L.track, gs: L.gs },
      { lat: m.lat / D, lon: m.lon / D, h: m.h, track: Math.atan2(m.vel[1], m.vel[0]) / D, gs: m.out.groundSpeed, ias: m.out.ias, heading: hdg }, SLOTS[this.slot]);
    this.err = { ahead: f.ahead, right: f.right, up: f.up };
    // The pilot moved the stick (the sim turned the autopilot off): hand over, do not grab control back. Tick the box again to re-engage.
    if (!ap.on) { this.hold = false; this.sim.beforeStep = null; this.sim.ap.maxVs = 9; this.sim.say('Formation hold off: you have control. Tick Formation hold to re-engage.', 6); this.onChange(); return; }
    ap.hdg = f.hdgCmd * D; ap.alt = f.hCmd + m.mslOffset; ap.spd = f.iasCmd;
  };

  private frame() {
    if (this.state !== 'flying') return;
    if (this.estimated && this.est && Date.now() - this.estAt > 1000) { this.estAt = Date.now(); this.traffic.inject(this.estAircraft()); }
    const L = this.leader();
    if (!L) { this.status = 'Lost the real flight (no data).'; return; }
    if (this.estimated && L.ac.onGround) { this.arrive(); return; } // the estimate reached the arrival airport
    const age = L.ageS;
    // New report: vertical rate history for the turbulence estimate, landing check.
    const fetched = L.ac.ageS;
    if (fetched !== this.lastFetched) {
      this.lastFetched = fetched;
      if (L.ac.vsMs !== null && !L.ac.onGround && !this.estimated) { this.vsHist.push(L.ac.vsMs * 196.85); if (this.vsHist.length > 8) this.vsHist.shift(); }
      this.realEdr = turbFromVs(this.vsHist);
      this.sim.realTurb = this.realEdr > 0.02 ? { edr: this.realEdr, name: 'real flight data' } : null;
      if (L.ac.onGround && this.stats.wasAirborne) { this.arrive(); return; }
    }
    const s = this.stats, dt = this.sim.frameTime;
    s.maxAltFt = Math.max(s.maxAltFt, (L.ac.altBaroM ?? 0) / FT);
    s.worst = Math.max(s.worst, this.sim.turb.edr);
    // Score: share of formation time spent in position.
    const m = this.sim.model, me = { lat: m.lat / D, lon: m.lon / D, h: m.h, track: 0, gs: 0, ias: 0, heading: 0 };
    const d = formationTargets({ lat: L.lat, lon: L.lon, h: L.hM, track: L.track, gs: L.gs }, me, SLOTS[this.slot]).dist;
    if (!this.sim.paused && !m.crashed) { s.held += dt; if (d < IN_SLOT_M) s.inSlot += dt; }
    // Draw the real flight. Fades when its data is older than 30 s (brief 4.5).
    const q = qFromEuler(L.track * D, L.pitch, this.roll), f = bodyFrame(L.lat * D, L.lon * D, L.hM, q);
    this.view?.update(f.matrix, L.ac.onGround || (L.ac.altBaroM ?? 9999) < 2500 && L.vs < 0, !this.window);
    this.view?.setAlpha(age > 30 ? clamp(1 - (age - 30) / 60, 0.25, 1) : 1);
    if (this.window && this.seat) this.windowView(f);
    // Marker follows the real flight (the same smoothed position the drawn A320 uses).
    if (this.ring && this.tag) {
      Cesium.Cartesian3.fromDegrees(L.lon, L.lat, L.hM, undefined, this.mk);
      const dl = formationTargets({ lat: L.lat, lon: L.lon, h: L.hM, track: L.track, gs: L.gs }, me, [0, 0, 0]).dist, show = !this.window;
      this.ring.position = this.mk; this.ring.show = show && dl > 150;
      this.tag.position = this.mk; this.tag.show = show;
      if (performance.now() - this.statusAt > 250) this.tag.text = dl >= 1000 ? `${this.callsign}  ${(dl / 1000).toFixed(1)} km` : `${this.callsign}  ${Math.round(dl)} m`;
    }
    // Status text 4 times a second (building strings every frame makes garbage for Safari to collect).
    const now = performance.now(); if (now - this.statusAt < 250) return; this.statusAt = now;
    const pct = s.held > 0 ? Math.round(100 * s.inSlot / s.held) : 0;
    const e = this.estimated ? this.est : null;
    this.status = `${this.callsign}${this.route ? '  ' + this.route + ' (scheduled)' : ''}\n` +
      (e ? `ESTIMATED position: no live data yet (checking every 60 s). Takeoff ${this.takeoff} (${e.zone}), ${Math.round((Date.now() - e.t0) / 60000)} min ago   ${Math.round((L.ac.altBaroM ?? 0) / FT / 100) * 100} ft   ${Math.round(L.gs / KT)} kt\n`
        : `Data age ${Math.round(age)} s${age > 30 ? ' (old, positions estimated)' : ''}   ${Math.round((L.ac.altBaroM ?? 0) / FT / 100) * 100} ft   ${Math.round(L.gs / KT)} kt\n`) +
      `Slot ${this.slot}: ${Math.round(d)} m away   In position ${pct}%${this.hold ? '' : '   (formation hold off)'}` +
      (this.hold && m.throttle > 0.98 && this.err.ahead > 50 ? `\nFull power and still behind: the real flight is faster than the ${this.sim.cfg.short} can fly here` : '') +
      (this.realEdr > 0.05 ? `\nBumps in the real flight's data: ${levelOf(this.realEdr)} (estimated)` : '');
  }

  private windowView(f: ReturnType<typeof bodyFrame>) {
    const C = Cesium.Cartesian3, seat = seatPosition(this.seat!), side = this.seat!.window === 'left' ? -1 : 1;
    // Look out of the window: sideways, a little down and forward. The window frame is drawn over the screen (#windowFrame).
    const dir = C.normalize(C.fromElements(f.ey.x * side + f.ex.x * 0.15 + f.ez.x * 0.12, f.ey.y * side + f.ex.y * 0.15 + f.ez.y * 0.12, f.ey.z * side + f.ex.z * 0.15 + f.ez.z * 0.12), new C());
    const up = C.negate(f.ez, new C());
    const v = look.apply(dir, up);
    this.viewer.camera.setView({ destination: f.at(seat), orientation: { direction: v.dir, up: v.up } });
  }

  private arrive() {
    const s = this.stats;
    this.summary = { callsign: this.callsign, route: this.route || 'route unknown', minutes: Math.round((performance.now() - s.t0) / 60000),
      maxAltFt: Math.round(s.maxAltFt / 100) * 100, worstTurb: levelOf(s.worst), inSlotPct: s.held > 0 ? Math.round(100 * s.inSlot / s.held) : 0 };
    this.state = 'arrived'; this.setWindow(false); this.setHold(false);
    this.status = `${this.callsign} has landed${this.estimated ? ' (estimated: no live data seen)' : ''}.`; clearTimeout(this.retry); this.onChange();
  }
}

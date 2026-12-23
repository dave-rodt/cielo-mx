import * as Cesium from 'cesium';
import { ageReply, type Aircraft, type TrafficReply } from './normalize';
import { predict, heightOf, alphaForAge, easeAngle, DROP_AFTER_S, MAX_EXTRAPOLATE_S, ANCHOR_EXTRAPOLATE_S } from './motion';
import { iconFor, iconUrl, sizeFor } from './icons';
import { PRESETS, type PresetName } from '../core/presets';
import { destination, distanceKm } from '../globe/geo';
import { beforeFrame, LABEL_FILL } from '../globe/globe';

// Live air traffic from the Worker (adsb.lol data). The Worker is used in dev too: its CORS rule allows localhost.
const BASE: string = import.meta.env.VITE_WX_API || 'https://cielo-mx-wx.cielo-mx.workers.dev';
const POLL_MS = 20_000;   // the Worker caches answers for 20 s, so polling faster would not give newer data
const HALF_BOX_DEG = 2.2; // about 130 NM each way; the Worker snaps it to a 0.5 degree grid
const M_TO_FT = 3.28084, MS_TO_KT = 1.94384;

interface Track {
  ac: Aircraft; fetchedAt: number; missed: number; visible: boolean;
  lat: number; lon: number; hM: number; track: number; // smoothed values that are drawn
  dLat: number; dLon: number; dH: number;             // drawn minus predicted when a new report came in; fades out over about 1 s
  bb: Cesium.Billboard; lb: Cesium.Label; iconKey: string; el: HTMLDivElement;
}
export interface TrafficItem { hex: string; callsign: string; lat: number; lon: number; hM: number; track: number; cls: Aircraft['cls']; followed: boolean; selected: boolean; ageS: number }

export class Traffic {
  enabled = true;
  tracks = new Map<string, Track>();
  selected: string | null = null; following: string | null = null;
  anchor: string | null = null;  // Fly Alongside: the polled box stays around this aircraft and it is always kept
  hidden = new Set<string>();    // drawn elsewhere (as a 3D model), so no icon
  status = 'traffic: waiting'; source = ''; remaining: number | null = null;
  mslOffset = 0; preset: PresetName = 'medium';
  onChange: () => void = () => {};
  onFollowChange: (on: boolean) => void = () => {};
  private bb: Cesium.BillboardCollection; private lb: Cesium.LabelCollection;
  private lastPoll = 0; private backoff = 0; private busy = false; private lastFrame = performance.now(); private lastText = 0; private lastRank = 0;
  private center: [number, number] = [19.4, -99.1]; private followEntity?: Cesium.Entity; private followPos = new Cesium.Cartesian3();
  private carto = new Cesium.Cartographic(); private tmp = new Cesium.Cartesian3();
  private noDepth = Number.POSITIVE_INFINITY; // see setDepthTest
  // Labels are HTML text over the globe (crisp at any render scale; Cesium's own labels are drawn into the scaled-down frame and go blocky when
  // dynamic resolution lowers it). HTML cannot be hidden by the cockpit, so from the cockpit (depth test on) the Cesium labels are used instead.
  private dom = Object.assign(document.createElement('div'), { id: 'tlabels' });

  constructor(private viewer: Cesium.Viewer) {
    document.body.appendChild(this.dom);
    this.bb = viewer.scene.primitives.add(new Cesium.BillboardCollection({ scene: viewer.scene }));
    this.lb = viewer.scene.primitives.add(new Cesium.LabelCollection({ scene: viewer.scene }));
    beforeFrame.addEventListener(() => this.frame()); // before Cesium points the Follow camera (see globe.ts)
    new Cesium.ScreenSpaceEventHandler(viewer.canvas).setInputAction((m: { position: Cesium.Cartesian2 }) => {
      const id = (viewer.scene.pick(m.position) as { id?: unknown } | undefined)?.id;
      if (typeof id === 'string' && this.tracks.has(id)) this.select(id);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  // ---- polling (call about once a second with the aircraft or camera position in degrees) ----
  tick(latDeg: number, lonDeg: number) {
    const f = this.tracks.get(this.anchor ?? this.following ?? '');
    this.center = f ? [f.lat, f.lon] : [latDeg, lonDeg]; // while following, the box stays around the followed aircraft
    const now = Date.now();
    if (now - this.lastRank > 1000) { this.rank(); this.lastRank = now; }
    if (!this.enabled || this.busy || document.hidden || now - this.lastPoll < POLL_MS + this.backoff) return;
    void this.poll();
  }

  private async poll() {
    this.busy = true; this.lastPoll = Date.now();
    const [lat, lon] = this.center, dLon = Math.min(5, HALF_BOX_DEG / Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    const q = `lamin=${(lat - HALF_BOX_DEG).toFixed(2)}&lomin=${(lon - dLon).toFixed(2)}&lamax=${(lat + HALF_BOX_DEG).toFixed(2)}&lomax=${(lon + dLon).toFixed(2)}`;
    try {
      const r = await fetch(`${BASE}/traffic/area?${q}`, { cache: 'no-store' }); // the Worker caches; a second browser cache only adds age
      if (!r.ok) throw new Error(r.status === 502 ? 'source busy' : `HTTP ${r.status}`);
      this.apply(await r.json() as TrafficReply);
      this.backoff = 0;
    } catch (e) {
      // Back off 15 s, 30 s, 60 s, up to 2 minutes. Aircraft already on screen keep moving by dead reckoning and fade as their data ages.
      this.backoff = Math.min(120_000, this.backoff ? this.backoff * 2 : 15_000);
      this.status = `traffic unavailable (${(e as Error).message}), retrying`;
    } finally { this.busy = false; this.onChange(); }
  }

  private apply(reply: TrafficReply) {
    const now = Date.now(), seen = new Set<string>(), { aircraft, clockOk } = ageReply(reply, now);
    this.source = reply.source; this.remaining = reply.remaining;
    for (const ac of aircraft) {
      seen.add(ac.hex);
      const t = this.tracks.get(ac.hex);
      if (t) this.refresh(t, ac, now); else this.create(ac, now);
    }
    for (const [hex, t] of this.tracks) if (!seen.has(hex) && hex !== this.anchor && ++t.missed >= 2) this.remove(hex, t);
    this.status = `traffic: ${aircraft.length} aircraft (${reply.source})${clockOk ? '' : '; this device\'s clock looks wrong, positions may lag'}`;
    this.rank();
  }

  // Remove one aircraft now (Fly Alongside drops its estimated flight when the live one appears).
  drop(hex: string) { const t = this.tracks.get(hex); if (t) this.remove(hex, t); }
  // Add or refresh one aircraft from another source (the callsign lookup).
  inject(ac: Aircraft) { const t = this.tracks.get(ac.hex); if (t) this.refresh(t, ac, Date.now()); else this.create(ac, Date.now()); this.rank(); }

  // New report for a known aircraft. The drawn position stays where it is and the difference to the new prediction fades out,
  // so a correction never makes the aircraft jump. (Easing the position itself would draw a moving aircraft about one easing
  // time behind its data: 230 m for an airliner.)
  private refresh(t: Track, ac: Aircraft, now: number) {
    t.ac = ac; t.fetchedAt = now; t.missed = 0;
    const p = predict(ac, ac.ageS, this.limit(ac.hex)), h = heightOf(ac, ac.ageS, this.mslOffset, ac.onGround ? t.hM : null);
    t.dLat = t.lat - p.lat; t.dLon = t.lon - p.lon; t.dH = t.hM - h;
  }
  private limit(hex: string) { return hex === this.anchor ? ANCHOR_EXTRAPOLATE_S : MAX_EXTRAPOLATE_S; }
  // Put the drawn position on the latest prediction at once, without the correction fade (Fly Alongside places the follower from it).
  snap(hex: string) {
    const t = this.tracks.get(hex); if (!t) return;
    const e = t.ac.ageS + (Date.now() - t.fetchedAt) / 1000, p = predict(t.ac, e, this.limit(hex));
    t.dLat = t.dLon = t.dH = 0; t.lat = p.lat; t.lon = p.lon; t.hM = heightOf(t.ac, e, this.mslOffset, null);
    if (p.trackDeg !== null) t.track = p.trackDeg;
  }
  get(hex: string) { const t = this.tracks.get(hex); return t ? { ac: t.ac, lat: t.lat, lon: t.lon, hM: t.hM, track: t.track, ageS: t.ac.ageS + (Date.now() - t.fetchedAt) / 1000 } : null; }

  private create(ac: Aircraft, now: number) {
    const p = predict(ac, ac.ageS), h = heightOf(ac, ac.ageS, this.mslOffset, null), key = this.keyFor(ac, false);
    const bb = this.bb.add({ id: ac.hex, image: iconUrl(iconFor(ac.cls)), scale: 0.5 * sizeFor(ac.cls), position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, h),
      scaleByDistance: new Cesium.NearFarScalar(2000, 1.4, 120000, 0.6), disableDepthTestDistance: this.noDepth, show: false });
    const lb = this.lb.add({ id: ac.hex, position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, h), text: '', font: '24px system-ui', scale: 0.5, fillColor: LABEL_FILL, outlineColor: Cesium.Color.BLACK, outlineWidth: 6,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(0, -30), verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 70000), disableDepthTestDistance: this.noDepth, show: false });
    const el = document.createElement('div'); el.className = 'tl'; el.style.display = 'none'; this.dom.appendChild(el);
    this.tracks.set(ac.hex, { ac, fetchedAt: now, missed: 0, visible: false, lat: p.lat, lon: p.lon, hM: h, track: ac.trackDeg ?? 0, dLat: 0, dLon: 0, dH: 0, bb, lb, iconKey: key, el });
  }

  private remove(hex: string, t: Track) {
    this.bb.remove(t.bb); this.lb.remove(t.lb); t.el.remove(); this.tracks.delete(hex);
    if (this.following === hex) this.stopFollow();
    if (this.selected === hex) this.selected = null;
  }

  private keyFor(ac: Aircraft, followed: boolean) { return `${iconFor(ac.cls)}/${followed ? 'blue' : 'white'}`; }

  // Keep the nearest N aircraft (N depends on the quality preset). Aircraft on the ground are shown only near the camera.
  private rank() {
    const [lat, lon] = this.center, cap = PRESETS[this.preset].trafficMax;
    const ranked = [...this.tracks.values()].map(t => ({ t, d: distanceKm(lat, lon, t.lat, t.lon) })).filter(x => !x.t.ac.onGround || x.d < 12).sort((a, b) => a.d - b.d);
    const keep = new Set(ranked.slice(0, cap).map(x => x.t));
    if (this.following) { const f = this.tracks.get(this.following); if (f) keep.add(f); }
    if (this.selected) { const s = this.tracks.get(this.selected); if (s) keep.add(s); }
    if (this.anchor) { const a = this.tracks.get(this.anchor); if (a) keep.add(a); }
    for (const t of this.tracks.values()) t.visible = keep.has(t);
  }

  // ---- drawing, every frame ----
  private frame() {
    const now = Date.now(), pn = performance.now(), dt = Math.min(0.2, (pn - this.lastFrame) / 1000); this.lastFrame = pn;
    const k = 1 - Math.exp(-dt / 1.0), updateText = now - this.lastText > 1000;
    if (updateText) this.lastText = now;
    const scene = this.viewer.scene;
    for (const [hex, t] of this.tracks) {
      const elapsed = t.ac.ageS + (now - t.fetchedAt) / 1000;
      if (elapsed > DROP_AFTER_S && hex !== this.anchor) { this.remove(hex, t); continue; }
      const show = (this.enabled || hex === this.anchor) && t.visible && !this.hidden.has(hex);
      const html = this.noDepth !== 0; // HTML labels everywhere except the cockpit
      t.bb.show = show; t.lb.show = show && t.lb.text !== '' && !html;
      if (!show || !html) t.el.style.display = 'none';
      let ground: number | null = null;
      if (t.ac.onGround) { this.carto.longitude = Cesium.Math.toRadians(t.lon); this.carto.latitude = Cesium.Math.toRadians(t.lat); ground = scene.globe.getHeight(this.carto) ?? null; }
      const p = predict(t.ac, elapsed, this.limit(hex)), h = heightOf(t.ac, elapsed, this.mslOffset, ground);
      // Predicted position plus the fading correction (see refresh).
      const fade = 1 - k; t.dLat *= fade; t.dLon *= fade; t.dH *= fade;
      t.lat = p.lat + t.dLat; t.lon = p.lon + t.dLon; t.hM = h + t.dH;
      if (p.trackDeg !== null) t.track = easeAngle(t.track, p.trackDeg, k);
      const pos = Cesium.Cartesian3.fromDegrees(t.lon, t.lat, t.hM);
      if (hex === this.following) Cesium.Cartesian3.clone(pos, this.followPos);
      if (!show) continue;
      t.bb.position = pos; t.lb.position = pos;
      t.bb.color = Cesium.Color.WHITE.withAlpha(alphaForAge(elapsed));
      // The icon points along the aircraft's motion as seen on the screen (project a point 300 m ahead).
      const [aLat, aLon] = destination(t.lat, t.lon, t.track, 300);
      const s0 = Cesium.SceneTransforms.worldToWindowCoordinates(scene, pos), s1 = Cesium.SceneTransforms.worldToWindowCoordinates(scene, Cesium.Cartesian3.fromDegrees(aLon, aLat, t.hM));
      if (html) {
        // Label 30 px above the icon, only within 70 km and in front of the camera (the Cesium label's own limits).
        const cam = scene.camera, near = Cesium.Cartesian3.distance(pos, cam.positionWC) < 70000 && Cesium.Cartesian3.dot(Cesium.Cartesian3.subtract(pos, cam.positionWC, this.tmp), cam.directionWC) > 0;
        if (s0 && near && t.lb.text !== '') { t.el.style.display = 'block'; t.el.style.transform = `translate(${Math.round(s0.x)}px, ${Math.round(s0.y - 30)}px) translate(-50%, -100%)`; }
        else t.el.style.display = 'none';
      }
      if (s0 && s1 && (Math.abs(s1.x - s0.x) + Math.abs(s1.y - s0.y) > 0.5)) t.bb.rotation = -Math.atan2(s1.x - s0.x, -(s1.y - s0.y));
      const key = this.keyFor(t.ac, hex === this.following);
      if (key !== t.iconKey) { t.bb.image = iconUrl(iconFor(t.ac.cls), hex === this.following ? 'blue' : 'white'); t.iconKey = key; }
      t.bb.scale = 0.5 * sizeFor(t.ac.cls) * (hex === this.selected ? 1.3 : 1);
      if (updateText) {
        const altFt = Math.max(0, Math.round((t.ac.onGround ? 0 : (t.ac.altBaroM ?? h)) * M_TO_FT / 100) * 100);
        t.el.textContent = t.lb.text = `${t.ac.callsign || t.ac.hex.toUpperCase()}\n${t.ac.onGround ? 'ground' : altFt.toLocaleString('en-US') + ' ft'}${elapsed > 30 ? `  ${Math.round(elapsed)} s old` : ''}`;
      }
    }
  }

  // ---- selection, details, follow ----
  // Icons and labels draw over everything by default (so terrain never hides them). From the cockpit they are depth tested
  // instead, so the cockpit's frame and panel hide them.
  setDepthTest(on: boolean) {
    this.noDepth = on ? 0 : Number.POSITIVE_INFINITY;
    for (const t of this.tracks.values()) t.bb.disableDepthTestDistance = t.lb.disableDepthTestDistance = this.noDepth;
  }

  select(hex: string | null) { this.selected = hex; this.rank(); this.onChange(); }

  details(hex: string): string[] | null {
    const t = this.tracks.get(hex); if (!t) return null;
    const a = t.ac, age = Math.round(a.ageS + (Date.now() - t.fetchedAt) / 1000);
    const alt = a.altBaroM !== null ? `${Math.round(a.altBaroM * M_TO_FT / 100) * 100} ft (pressure altitude)` : 'unknown';
    return [
      `${a.callsign || '(no callsign)'}   ${a.hex.toUpperCase()}`,
      [a.reg, a.type].filter(Boolean).join('  ') || 'type unknown',
      `Altitude ${a.onGround ? 'on the ground' : alt}`,
      `Speed ${a.gsMs !== null ? Math.round(a.gsMs * MS_TO_KT) + ' kt' : '?'}   Track ${a.trackDeg !== null ? Math.round(a.trackDeg) + '°' : '?'}`,
      `Vertical ${a.vsMs !== null ? Math.round(a.vsMs * 196.85) + ' fpm' : '?'}`,
      `Data age ${age} s (${a.source}, positions between reports are estimated)`,
    ];
  }

  follow(hex: string) {
    const t = this.tracks.get(hex); if (!t) return;
    this.following = hex; this.selected = hex; this.rank();
    this.followPos = Cesium.Cartesian3.fromDegrees(t.lon, t.lat, t.hM);
    this.followEntity ??= this.viewer.entities.add({ position: new Cesium.CallbackPositionProperty(() => this.followPos, false), point: { pixelSize: 1, color: Cesium.Color.TRANSPARENT } });
    const hd = t.track * Math.PI / 180; // start 350 m behind and 90 m above, then the user can orbit with the mouse or finger
    this.followEntity.viewFrom = new Cesium.ConstantProperty(new Cesium.Cartesian3(-Math.sin(hd) * 350, -Math.cos(hd) * 350, 90));
    this.viewer.trackedEntity = this.followEntity;
    this.onFollowChange(true); this.onChange();
  }

  stopFollow() {
    this.following = null; this.viewer.trackedEntity = undefined;
    this.onFollowChange(false); this.onChange();
  }

  // Aircraft to draw on the 2D map and so on.
  items(): TrafficItem[] {
    const now = Date.now();
    return [...this.tracks.entries()].filter(([, t]) => t.visible).map(([hex, t]) => ({ hex, callsign: t.ac.callsign, lat: t.lat, lon: t.lon, hM: t.hM, track: t.track, cls: t.ac.cls,
      followed: hex === this.following, selected: hex === this.selected, ageS: t.ac.ageS + (now - t.fetchedAt) / 1000 }));
  }
}

// One flight by callsign through the Worker. Empty list = not airborne (or not seen by any receiver right now).
export async function fetchCallsign(cs: string): Promise<Aircraft[]> {
  const r = await fetch(`${BASE}/traffic/callsign/${encodeURIComponent(cs)}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 502 ? 'source busy' : `HTTP ${r.status}`);
  return ageReply((await r.json()) as TrafficReply).aircraft;
}

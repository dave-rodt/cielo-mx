import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Traffic } from '../traffic/traffic';
import { iconFor, iconUrl } from '../traffic/icons';

// Small 2D map: you (gold), your trail, live traffic (white), the followed flight (blue). Tiles: OpenStreetMap standard tiles, used under
// https://operations.osmfoundation.org/policies/tiles/ : attribution stays visible, only tiles for the visible area are requested (no prefetch),
// zoom is capped, and the tiles must NOT be cached for offline use by a service worker (policy forbids offline use).
export interface Me { lat: number; lon: number; headingDeg: number }

export class Map2D {
  private map: L.Map; private meMarker: L.Marker; private trail: L.Polyline; private markers = new Map<string, { m: L.Marker; img: HTMLImageElement; key: string }>();
  private auto = true; private lastTrail = 0; private shown = true; private timer = 0;

  constructor(private el: HTMLElement, private traffic: Traffic, private getMe: () => Me | null, private getCenter: () => [number, number]) {
    this.map = L.map(el, { zoomControl: true, attributionControl: true, zoomSnap: 0.5, minZoom: 4, maxZoom: 12 }).setView([19.4, -99.1], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 12, keepBuffer: 1, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · Traffic: <a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> (<a href="https://opendatacommons.org/licenses/odbl/1.0/" target="_blank" rel="noopener">ODbL</a>)' }).addTo(this.map);
    this.map.attributionControl.setPrefix(false); // keep only the OpenStreetMap credit
    this.trail = L.polyline([], { color: '#ffd166', weight: 2.5, opacity: 0.85 }).addTo(this.map);
    this.meMarker = L.marker([19.4, -99.1], { icon: this.iconFor('me', 'gold', 30), keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(this.map);
    this.map.on('dragstart', () => { this.auto = false; });
    const Recenter = L.Control.extend({ onAdd: () => { const b = L.DomUtil.create('button', 'recenter'); b.textContent = '⌖'; b.title = 'Center on the aircraft'; b.setAttribute('aria-label', b.title); b.onclick = (e) => { e.stopPropagation(); this.auto = true; }; return b; } });
    new Recenter({ position: 'bottomleft' }).addTo(this.map);
    this.timer = window.setInterval(() => this.update(), 250); // 4 updates a second is smooth enough for a small map
  }

  private iconFor(kind: Parameters<typeof iconFor>[0] | 'me', tint: 'white' | 'blue' | 'gold', px: number): L.DivIcon {
    const k = kind === 'me' ? 'me' : iconFor(kind);
    return L.divIcon({ className: 'ac-icon', iconSize: [px, px], iconAnchor: [px / 2, px / 2], html: `<img src="${iconUrl(k, tint)}" width="${px}" height="${px}">` });
  }

  setVisible(on: boolean) { this.shown = on; this.el.style.display = on ? 'block' : 'none'; if (on) this.map.invalidateSize(); }

  private update() {
    if (!this.shown || document.hidden) return;
    const me = this.getMe(), now = Date.now();
    if (me) {
      this.meMarker.setLatLng([me.lat, me.lon]);
      const img = this.meMarker.getElement()?.querySelector('img'); if (img) img.style.transform = `rotate(${me.headingDeg}deg)`;
      if (now - this.lastTrail > 2000) { this.lastTrail = now; const pts = this.trail.getLatLngs() as L.LatLng[]; pts.push(L.latLng(me.lat, me.lon)); if (pts.length > 900) pts.shift(); this.trail.setLatLngs(pts); }
    }
    const items = this.traffic.items(), seen = new Set<string>();
    const followed = items.find(i => i.followed);
    for (const it of items) {
      seen.add(it.hex);
      const key = `${it.cls}/${it.followed ? 'blue' : 'white'}`;
      let e = this.markers.get(it.hex);
      if (!e) {
        const m = L.marker([it.lat, it.lon], { icon: this.iconFor(it.cls, it.followed ? 'blue' : 'white', 22), keyboard: false, interactive: true }).addTo(this.map);
        m.on('click', () => this.traffic.select(it.hex));
        e = { m, img: m.getElement()!.querySelector('img') as HTMLImageElement, key }; this.markers.set(it.hex, e);
      } else if (e.key !== key) { e.m.setIcon(this.iconFor(it.cls, it.followed ? 'blue' : 'white', 22)); e.img = e.m.getElement()!.querySelector('img') as HTMLImageElement; e.key = key; }
      e.m.setLatLng([it.lat, it.lon]);
      e.m.getElement()?.setAttribute('title', `${it.callsign || it.hex.toUpperCase()}  ${Math.round(it.hM * 3.28084 / 100) * 100} ft`);
      e.img.style.transform = `rotate(${it.track}deg)`; e.img.style.opacity = String(it.ageS > 60 ? 0.4 : 1);
    }
    for (const [hex, e] of this.markers) if (!seen.has(hex)) { e.m.remove(); this.markers.delete(hex); }
    if (this.auto) { const c: [number, number] = followed ? [followed.lat, followed.lon] : me ? [me.lat, me.lon] : this.getCenter(); this.map.setView(c, this.map.getZoom(), { animate: false }); }
  }
}

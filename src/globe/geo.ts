// Great-circle bearing in degrees (0 = north) from point 1 to point 2.
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const dLon = (lon2 - lon1) * r;
  const y = Math.sin(dLon) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos(dLon);
  return (Math.atan2(y, x) / r + 360) % 360;
}

// Point reached from (lat, lon) after moving distM along bearing (spherical earth, fine for short distances).
export function destination(lat: number, lon: number, bearing: number, distM: number): [number, number] {
  const R = 6371008.8, r = Math.PI / 180, d = distM / R, b = bearing * r;
  const la1 = lat * r, lo1 = lon * r;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return [la2 / r, ((lo2 / r + 540) % 360) - 180];
}

// Great-circle distance in kilometers (haversine).
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

// Sunset in local mean solar time (hours), for the time-of-day choices. Declination from the usual cosine approximation
// (error under 2 degrees), no refraction or equation of time: good to about 15 minutes, enough for "golden hour" and "night".
// https://en.wikipedia.org/wiki/Sunrise_equation
export function sunsetSolarHour(latDeg: number, date: Date): number {
  const doy = (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86_400_000;
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * Math.PI / 180;
  const c = -Math.tan(latDeg * Math.PI / 180) * Math.tan(decl);
  return 12 + Math.acos(Math.max(-1, Math.min(1, c))) * 12 / Math.PI;
}

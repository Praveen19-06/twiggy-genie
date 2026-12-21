/** Distance and delivery-time model. Kept deliberately simple and documented in ARCHITECTURE.md. */

export const CITY_CENTERS: Record<string, { lat: number; lng: number; address: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, address: 'MG Road, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, address: 'Bandra West, Mumbai' },
  Delhi: { lat: 28.6315, lng: 77.2167, address: 'Connaught Place, New Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, address: 'Banjara Hills, Hyderabad' },
  Chennai: { lat: 13.0827, lng: 80.2707, address: 'T. Nagar, Chennai' },
  Pune: { lat: 18.5204, lng: 73.8567, address: 'Koregaon Park, Pune' },
};
export const CITIES = Object.keys(CITY_CENTERS);

export function normalizeCity(c: string | undefined | null): string | null {
  if (!c) return null;
  const k = c.trim().toLowerCase();
  const alias: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai' };
  if (alias[k]) return alias[k];
  return CITIES.find((x) => x.toLowerCase() === k) ?? null;
}

/** Average rider speed in city traffic and a fixed pickup/handoff overhead. */
export const RIDER_KMPH = 20;
export const HANDOFF_MINUTES = 5;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(km: number): number {
  return Math.ceil((km / RIDER_KMPH) * 60) + HANDOFF_MINUTES;
}

/** Delivery ETA = prep time + distance-based travel time. For a cart, the slowest dish sets prep time. */
export function etaMinutes(prepMinutes: number, km: number): number {
  return prepMinutes + travelMinutes(km);
}

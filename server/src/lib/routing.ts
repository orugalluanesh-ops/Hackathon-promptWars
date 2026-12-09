export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface HazardInput {
  id: string;
  name: string;
  hazard_type: string;
  severity: string;
  lat: number;
  lng: number;
  radius_km: number;
}

export interface RouteResult {
  waypoints: GeoPoint[];
  distanceKm: number;
  etaMinutes: number;
  riskScore: number;
  hazardsAvoided: string[];
  routeNotes: string;
}

const EARTH_RADIUS_KM = 6371;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pointToSegmentDistanceKm(p: GeoPoint, a: GeoPoint, b: GeoPoint): number {
  // Local equirectangular projection around midpoint
  const midLatRad = (((a.lat + b.lat) / 2) * Math.PI) / 180;
  const kx = 111.32 * Math.cos(midLatRad);
  const ky = 110.57;

  const ax = a.lng * kx;
  const ay = a.lat * ky;
  const bx = b.lng * kx;
  const by = b.lat * ky;
  const px = p.lng * kx;
  const py = p.lat * ky;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function computeHazardAwareRoute(
  origin: GeoPoint,
  destination: GeoPoint,
  hazards: HazardInput[],
  vehicleType: string
): RouteResult {
  const isAerial = vehicleType === 'MEDEVAC_HELI';
  const isAmphib = vehicleType === 'AMPHIBIOUS';

  const intersecting = hazards.filter((h) => {
    if (isAerial && h.hazard_type !== 'POWER_ARC') return false;
    const dist = pointToSegmentDistanceKm({ lat: h.lat, lng: h.lng }, origin, destination);
    return dist < h.radius_km * 1.05;
  });

  const waypoints: GeoPoint[] = [{ ...origin, label: origin.label || 'Origin Hub' }];
  const hazardsAvoided: string[] = [];

  if (!isAerial && intersecting.length > 0) {
    // Pick the primary blocking hazard and compute two candidate perpendicular bypasses, choosing shorter safe one
    const primary = intersecting[0];
    hazardsAvoided.push(primary.name);

    const midLatRad = (((origin.lat + destination.lat) / 2) * Math.PI) / 180;
    const kx = 111.32 * Math.cos(midLatRad);
    const ky = 110.57;

    const dx = (destination.lng - origin.lng) * kx;
    const dy = (destination.lat - origin.lat) * ky;
    const norm = Math.hypot(dx, dy) || 1;
    // Perpendicular unit vector in km space
    const px = -dy / norm;
    const py = dx / norm;

    const offsetKm = primary.radius_km + 1.4;
    const cand1: GeoPoint = {
      lat: primary.lat + (py * offsetKm) / ky,
      lng: primary.lng + (px * offsetKm) / kx,
      label: `Bypass N-${primary.name.split(' ')[0]}`,
    };
    const cand2: GeoPoint = {
      lat: primary.lat - (py * offsetKm) / ky,
      lng: primary.lng - (px * offsetKm) / kx,
      label: `Bypass S-${primary.name.split(' ')[0]}`,
    };

    const dist1 = haversineKm(origin, cand1) + haversineKm(cand1, destination);
    const dist2 = haversineKm(origin, cand2) + haversineKm(cand2, destination);
    waypoints.push(dist1 <= dist2 ? cand1 : cand2);
  } else if (intersecting.length > 0) {
    hazardsAvoided.push(...intersecting.map((h) => `${h.name} (Overflight)`));
  }

  waypoints.push({ ...destination, label: destination.label || 'Incident Dropzone' });

  let totalDistance = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    totalDistance += haversineKm(waypoints[i], waypoints[i + 1]);
  }
  totalDistance = Number(totalDistance.toFixed(2));

  // Vehicle speed model (km/h)
  const speedKmh =
    vehicleType === 'MEDEVAC_HELI'
      ? 145
      : vehicleType === 'AMPHIBIOUS'
      ? 42
      : vehicleType === 'MOBILE_GRID'
      ? 38
      : 48;

  const etaMinutes = Math.max(4, Math.round((totalDistance / speedKmh) * 60) + (hazardsAvoided.length > 0 ? 4 : 2));

  // Risk score calculation
  let riskScore = 0.08 + Math.min(0.18, totalDistance * 0.008);
  for (const h of intersecting) {
    if (isAerial) {
      riskScore += h.hazard_type === 'POWER_ARC' ? 0.16 : 0.04;
    } else if (isAmphib && h.hazard_type === 'FLOOD_BARRIER') {
      riskScore += 0.09;
    } else {
      riskScore += h.severity === 'CRITICAL' ? 0.19 : h.severity === 'HIGH' ? 0.14 : 0.08;
    }
  }
  riskScore = Number(Math.min(0.95, riskScore).toFixed(2));

  const routeNotes =
    hazardsAvoided.length > 0
      ? `Avoided ${hazardsAvoided.join(', ')} via tactical detour.`
      : 'Clear primary corridor; nominal terrain clearance.';

  return {
    waypoints,
    distanceKm: totalDistance,
    etaMinutes,
    riskScore,
    hazardsAvoided,
    routeNotes,
  };
}

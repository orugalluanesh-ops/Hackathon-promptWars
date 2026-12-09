import type { AuthUser, OverviewSnapshot } from '../types.ts';

const TOKEN_KEY = 'reliefgrid_jwt';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => request<{ user: AuthUser }>('/auth/me'),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  overview: () => request<OverviewSnapshot>('/overview'),
  createIncident: (payload: {
    title: string;
    category: string;
    severity: string;
    sector: string;
    affectedPop: number;
    requiredSupplies: Record<string, number>;
    autoTrigger: boolean;
  }) =>
    request('/incidents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateIncidentStatus: (id: string, status: string) =>
    request(`/incidents/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  launchSwarm: (incidentId: string, forceAutonomous = false) =>
    request('/swarm/launch', {
      method: 'POST',
      body: JSON.stringify({ incidentId, forceAutonomous }),
    }),
  approveMission: (missionId: string) =>
    request(`/swarm/missions/${missionId}/approve`, { method: 'POST' }),
  restockInventory: (warehouseId: string, sku: string, addQuantity: number) =>
    request('/inventory/restock', {
      method: 'POST',
      body: JSON.stringify({ warehouseId, sku, addQuantity }),
    }),
  transferInventory: (fromWarehouseId: string, toWarehouseId: string, sku: string, quantity: number) =>
    request('/inventory/transfer', {
      method: 'POST',
      body: JSON.stringify({ fromWarehouseId, toWarehouseId, sku, quantity }),
    }),
  refuelFleet: (id: string) => request(`/fleet/${id}/refuel`, { method: 'POST' }),
  createHazard: (payload: { name: string; hazardType: string; severity: string; lat: number; lng: number; radiusKm: number }) =>
    request('/hazards', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleHazard: (id: string) => request(`/hazards/${id}/toggle`, { method: 'PATCH' }),
  toggleRule: (id: string) => request(`/automation/rules/${id}/toggle`, { method: 'PATCH' }),
  triggerScenario: (scenario: 'MONSOON_SURGE' | 'HOSPITAL_BLACKOUT') =>
    request('/simulations/trigger', {
      method: 'POST',
      body: JSON.stringify({ scenario }),
    }),
  verifyAuditChain: () => request<{ valid: boolean; total: number; brokenAtId?: string }>('/audit/verify'),
};

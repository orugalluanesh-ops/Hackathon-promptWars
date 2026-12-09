export type UserRole = 'COMMANDER' | 'OPERATOR' | 'AUDITOR';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  badgeId: string;
}

export interface Incident {
  id: string;
  code: string;
  title: string;
  category: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'OPEN' | 'TRIAGED' | 'DISPATCHED' | 'RESOLVED';
  sector: string;
  lat: number;
  lng: number;
  affected_pop: number;
  required_supplies_json: string;
  priority_score: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  status: 'ONLINE' | 'CONGESTED' | 'LOW_STOCK' | 'OFFLINE';
  capacity_pct: number;
  updated_at: string;
}

export interface InventoryItem {
  id: string;
  warehouse_id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  reserved: number;
  reorder_threshold: number;
  updated_at: string;
}

export interface FleetUnit {
  id: string;
  callsign: string;
  vehicle_type: 'CARGO_TRUCK' | 'MEDEVAC_HELI' | 'AMPHIBIOUS' | 'MOBILE_GRID';
  status: 'IDLE' | 'EN_ROUTE' | 'DELIVERING' | 'MAINTENANCE';
  home_warehouse_id: string;
  current_lat: number;
  current_lng: number;
  fuel_pct: number;
  capacity_units: number;
  assigned_mission_id: string | null;
  updated_at: string;
}

export interface HazardZone {
  id: string;
  name: string;
  hazard_type: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  lat: number;
  lng: number;
  radius_km: number;
  active: number;
  created_at: string;
}

export interface Dispatch {
  id: string;
  mission_id: string | null;
  incident_id: string;
  warehouse_id: string;
  fleet_unit_id: string;
  status: 'PLANNED' | 'AWAITING_APPROVAL' | 'ACTIVE' | 'COMPLETED' | 'ABORTED';
  cargo_json: string;
  route_json: string;
  distance_km: number;
  eta_minutes: number;
  risk_score: number;
  progress_pct: number;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentRecord {
  id: string;
  codename: string;
  role_title: string;
  specialty: string;
  status: 'IDLE' | 'THINKING' | 'EXECUTING' | 'WAITING_APPROVAL' | 'ERROR';
  model_mode: string;
  tasks_completed: number;
  confidence_avg: number;
  last_heartbeat: string;
  config_json: string;
}

export interface SwarmMission {
  id: string;
  mission_code: string;
  incident_id: string;
  trigger_type: string;
  status: 'RUNNING' | 'AWAITING_APPROVAL' | 'EXECUTED' | 'FAILED' | 'VETOED';
  orchestrator_summary: string;
  confidence_score: number;
  plan_json: string;
  started_at: string;
  completed_at: string | null;
}

export interface AgentMessage {
  id: string;
  mission_id: string;
  from_agent: string;
  to_agent: string;
  message_type: string;
  summary: string;
  payload_json?: string;
  payload?: Record<string, unknown>;
  confidence: number;
  created_at: string;
}

export interface AutomationRule {
  id: string;
  name: string;
  description: string;
  trigger_event: string;
  condition_json: string;
  action_type: string;
  enabled: number;
  require_human_approval: number;
  executions_count: number;
  last_triggered_at: string | null;
}

export interface AuditLog {
  id: string;
  actor_id: string;
  actor_role: string;
  actor_type: string;
  action: string;
  resource_type: string;
  resource_id: string;
  verdict: 'ALLOWED' | 'DENIED' | 'FLAGGED';
  details_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at: string;
}

export interface OverviewSnapshot {
  llmMode: string;
  incidents: Incident[];
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  fleet: FleetUnit[];
  hazards: HazardZone[];
  dispatches: Dispatch[];
  agents: AgentRecord[];
  missions: SwarmMission[];
  messages: AgentMessage[];
  rules: AutomationRule[];
  auditLogs: AuditLog[];
}

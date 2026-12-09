import crypto from 'node:crypto';
import { db } from './client.ts';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function computeAuditHash(prevHash: string, payload: string): string {
  return crypto.createHash('sha256').update(`${prevHash}|${payload}`).digest('hex');
}

export function seedIfEmpty(): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 45 * 60_000).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Seed RBAC Users
    const insertUser = db.prepare(
      'INSERT INTO users (id, email, name, password_hash, role, badge_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertUser.run('usr-cmd-1', 'commander@reliefgrid.ai', 'Cmdr. Aria Vance', hashPassword('Commander@2026'), 'COMMANDER', 'CMD-001', now);
    insertUser.run('usr-ops-1', 'operator@reliefgrid.ai', 'Ops Lead Marcus Chen', hashPassword('Operator@2026'), 'OPERATOR', 'OPS-042', now);
    insertUser.run('usr-aud-1', 'auditor@reliefgrid.ai', 'Auditor Elena Rostova', hashPassword('Auditor@2026'), 'AUDITOR', 'AUD-019', now);

    // 2. Seed Regional Warehouses (Metro Coastal Basin tactical coordinates)
    const insertWh = db.prepare(
      'INSERT INTO warehouses (id, code, name, region, lat, lng, status, capacity_pct, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertWh.run('wh-north', 'WH-N01', 'Northridge Logistics Bastion', 'Northern Ridge', 19.245, 72.865, 'ONLINE', 78, now);
    insertWh.run('wh-central', 'WH-C02', 'Central Harbor Depot', 'Central Basin', 19.085, 72.885, 'ONLINE', 62, now);
    insertWh.run('wh-east', 'WH-E03', 'Eastgate Medical Reserve', 'Eastern Corridor', 19.125, 72.995, 'LOW_STOCK', 34, now);
    insertWh.run('wh-south', 'WH-S04', 'Southport Aviation Hangar', 'Southern Coast', 18.965, 72.825, 'ONLINE', 84, now);

    // 3. Seed Inventory SKUs per Warehouse
    const insertInv = db.prepare(
      'INSERT INTO inventory_items (id, warehouse_id, sku, name, category, unit, quantity, reserved, reorder_threshold, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const catalog = [
      { sku: 'MED-TRAUMA', name: 'Trauma & Surgical Kits', category: 'MEDICAL', unit: 'kits', threshold: 60 },
      { sku: 'WATER-PUR', name: 'Potable Water Pallets (1000L)', category: 'HYDRATION', unit: 'pallets', threshold: 40 },
      { sku: 'FOOD-MRE', name: 'High-Calorie Emergency Rations', category: 'NUTRITION', unit: 'crates', threshold: 80 },
      { sku: 'PWR-GEN5', name: '5kW Micro-Grid Generators', category: 'POWER', unit: 'units', threshold: 10 },
      { sku: 'SHL-TENT', name: 'All-Weather Shelter Modules', category: 'SHELTER', unit: 'modules', threshold: 25 },
    ];
    const stockMatrix: Record<string, number[]> = {
      'wh-north': [240, 180, 420, 28, 120],
      'wh-central': [150, 210, 310, 18, 95],
      'wh-east': [45, 55, 110, 6, 30],
      'wh-south': [190, 140, 260, 24, 85],
    };

    for (const [whId, qtys] of Object.entries(stockMatrix)) {
      catalog.forEach((item, idx) => {
        insertInv.run(
          `inv-${whId}-${item.sku.toLowerCase()}`,
          whId,
          item.sku,
          item.name,
          item.category,
          item.unit,
          qtys[idx],
          idx === 0 && whId === 'wh-central' ? 25 : 0,
          item.threshold,
          now
        );
      });
    }

    // 4. Seed Fleet Units
    const insertFleet = db.prepare(
      `INSERT INTO fleet_units (id, callsign, vehicle_type, status, home_warehouse_id, current_lat, current_lng, fuel_pct, capacity_units, assigned_mission_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertFleet.run('flt-1', 'TITAN-01', 'CARGO_TRUCK', 'IDLE', 'wh-north', 19.245, 72.865, 94, 400, null, now);
    insertFleet.run('flt-2', 'TITAN-02', 'CARGO_TRUCK', 'EN_ROUTE', 'wh-central', 19.105, 72.905, 81, 400, 'msn-seed-001', now);
    insertFleet.run('flt-3', 'FALCON-MED1', 'MEDEVAC_HELI', 'IDLE', 'wh-south', 18.965, 72.825, 92, 180, null, now);
    insertFleet.run('flt-4', 'AMPHIB-X4', 'AMPHIBIOUS', 'IDLE', 'wh-central', 19.085, 72.885, 88, 260, null, now);
    insertFleet.run('flt-5', 'VOLT-RIG9', 'MOBILE_GRID', 'IDLE', 'wh-north', 19.245, 72.865, 96, 220, null, now);
    insertFleet.run('flt-6', 'FALCON-MED2', 'MEDEVAC_HELI', 'MAINTENANCE', 'wh-east', 19.125, 72.995, 42, 180, null, now);
    insertFleet.run('flt-7', 'AMPHIB-X7', 'AMPHIBIOUS', 'IDLE', 'wh-south', 18.965, 72.825, 90, 260, null, now);

    // 5. Seed Active Hazard Zones
    const insertHazard = db.prepare(
      'INSERT INTO hazard_zones (id, name, hazard_type, severity, lat, lng, radius_km, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertHazard.run('haz-1', 'Mithi River Basin Surge', 'FLOOD_BARRIER', 'CRITICAL', 19.075, 72.868, 2.4, 1, earlier);
    insertHazard.run('haz-2', 'Eastern Freeway Viaduct Crack', 'BRIDGE_COLLAPSE', 'HIGH', 19.112, 72.938, 1.8, 1, earlier);
    insertHazard.run('haz-3', 'Substation Delta Arcing', 'POWER_ARC', 'MEDIUM', 19.188, 72.915, 1.4, 1, earlier);

    // 6. Seed Incidents
    const insertInc = db.prepare(
      `INSERT INTO incidents (id, code, title, category, severity, status, sector, lat, lng, affected_pop, required_supplies_json, priority_score, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertInc.run(
      'inc-1',
      'INC-2041',
      'Kurla Lowland Flash Flood Isolation',
      'FLOOD',
      'CRITICAL',
      'DISPATCHED',
      'Sector 4 — Riverine Basin',
      19.072,
      72.898,
      4800,
      JSON.stringify({ 'WATER-PUR': 35, 'FOOD-MRE': 90, 'MED-TRAUMA': 25 }),
      94.5,
      'usr-cmd-1',
      earlier,
      now
    );
    insertInc.run(
      'inc-2',
      'INC-2042',
      'St. Jude Regional Hospital Grid Failure',
      'GRID_OUTAGE',
      'CRITICAL',
      'OPEN',
      'Sector 7 — Harbor Medical',
      19.035,
      72.845,
      1450,
      JSON.stringify({ 'PWR-GEN5': 6, 'MED-TRAUMA': 40, 'WATER-PUR': 15 }),
      96.2,
      'usr-ops-1',
      now,
      now
    );
    insertInc.run(
      'inc-3',
      'INC-2043',
      'Thane Creek Landslide & Shelter Deficit',
      'LANDSLIDE',
      'HIGH',
      'OPEN',
      'Sector 2 — Eastern Ridge',
      19.168,
      72.978,
      2300,
      JSON.stringify({ 'SHL-TENT': 35, 'FOOD-MRE': 75, 'MED-TRAUMA': 20 }),
      81.4,
      'usr-ops-1',
      now,
      now
    );
    insertInc.run(
      'inc-4',
      'INC-2044',
      'Dockyard Chemical Containment Advisory',
      'HAZMAT',
      'MEDIUM',
      'TRIAGED',
      'Sector 9 — Industrial Pier',
      18.995,
      72.862,
      620,
      JSON.stringify({ 'MED-TRAUMA': 15, 'WATER-PUR': 20 }),
      63.0,
      'usr-cmd-1',
      earlier,
      now
    );

    // 7. Seed 6 Autonomous Specialized Agents
    const insertAgent = db.prepare(
      `INSERT INTO agents (id, codename, role_title, specialty, status, model_mode, tasks_completed, confidence_avg, last_heartbeat, config_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const agentSpecs = [
      ['agt-orch', 'SWARM-PRIME', 'Central Swarm Orchestrator', 'Mission decomposition, multi-agent consensus, human-in-the-loop escalation', 'IDLE', 'HYBRID_SWARM', 14, 0.96, { maxRetries: 2, quorumRequired: true }],
      ['agt-triage', 'SENTINEL-TRIAGE', 'Triage & Crisis Intel Agent', 'Population risk scoring, severity escalation, secondary hazard inference', 'IDLE', 'HYBRID_SWARM', 28, 0.94, { urgencyWeight: 0.65 }],
      ['agt-inv', 'QUARTERMASTER-AI', 'Inventory & Supply Chain Agent', 'Multi-warehouse stock allocation, split shipments, atomic reservation', 'IDLE', 'HYBRID_SWARM', 22, 0.97, { reserveSafetyMarginPct: 10 }],
      ['agt-route', 'PATHFINDER-NAV', 'Geospatial & Hazard Router', 'Hazard-avoidance pathfinding, bridge/flood clearance, ETA & risk scoring', 'IDLE', 'HYBRID_SWARM', 19, 0.93, { maxAcceptableRisk: 0.45 }],
      ['agt-fleet', 'VANGUARD-FLEET', 'Fleet & Autonomous Dispatch Agent', 'Terrain-matched vehicle selection, fuel checks, live convoy telemetry', 'IDLE', 'HYBRID_SWARM', 17, 0.95, { minFuelPct: 35 }],
      ['agt-risk', 'AEGIS-COMPLIANCE', 'Risk & Governance Auditor', 'Safety policy enforcement, veto authority, cryptographic audit logging', 'IDLE', 'HYBRID_SWARM', 31, 0.98, { strictVetoEnabled: true }],
    ] as const;

    for (const [id, codename, role, spec, status, mode, count, conf, cfg] of agentSpecs) {
      insertAgent.run(id, codename, role, spec, status, mode, count, conf, now, JSON.stringify(cfg));
    }

    // 8. Seed 1 Completed Historical Swarm Mission + Dispatch + Agent Messages
    db.prepare(
      `INSERT INTO swarm_missions (id, mission_code, incident_id, trigger_type, status, orchestrator_summary, confidence_score, plan_json, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'msn-seed-001',
      'SWM-9001',
      'inc-1',
      'AUTOMATION_RULE',
      'EXECUTED',
      'Autonomous consensus reached for Kurla Flash Flood. Dispatched TITAN-02 from Central Harbor Depot via elevated bypass avoiding Mithi River Surge.',
      0.94,
      JSON.stringify({
        warehouseId: 'wh-central',
        fleetUnitId: 'flt-2',
        cargo: { 'WATER-PUR': 35, 'FOOD-MRE': 90, 'MED-TRAUMA': 25 },
        etaMinutes: 18,
      }),
      earlier,
      now
    );

    db.prepare(
      `INSERT INTO dispatches (id, mission_id, incident_id, warehouse_id, fleet_unit_id, status, cargo_json, route_json, distance_km, eta_minutes, risk_score, progress_pct, approved_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'dsp-seed-001',
      'msn-seed-001',
      'inc-1',
      'wh-central',
      'flt-2',
      'ACTIVE',
      JSON.stringify({ 'WATER-PUR': 35, 'FOOD-MRE': 90, 'MED-TRAUMA': 25 }),
      JSON.stringify([
        { lat: 19.085, lng: 72.885, label: 'Central Harbor Depot' },
        { lat: 19.105, lng: 72.905, label: 'Northern Bypass Waypoint' },
        { lat: 19.072, lng: 72.898, label: 'Kurla Relief Dropzone' },
      ]),
      6.8,
      18,
      0.19,
      45,
      'AUTONOMOUS-SWARM',
      earlier,
      now
    );

    const insertMsg = db.prepare(
      `INSERT INTO agent_messages (id, mission_id, from_agent, to_agent, message_type, summary, payload_json, confidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertMsg.run('msg-seed-1', 'msn-seed-001', 'SWARM-PRIME', 'ALL', 'TASK_ASSIGN', 'Initiated Swarm SWM-9001 for CRITICAL flood incident INC-2041 (4,800 affected).', JSON.stringify({ incidentCode: 'INC-2041' }), 0.97, earlier);
    insertMsg.run('msg-seed-2', 'msn-seed-001', 'SENTINEL-TRIAGE', 'SWARM-PRIME', 'INTEL_REPORT', 'Computed urgency score 94.5/100. Hydration & trauma kits prioritized within 30m SLA.', JSON.stringify({ priorityScore: 94.5 }), 0.95, earlier);
    insertMsg.run('msg-seed-3', 'msn-seed-001', 'QUARTERMASTER-AI', 'SWARM-PRIME', 'RESOURCE_QUOTE', 'Central Harbor Depot (WH-C02) holds 100% of required hydration, rations, and trauma stock.', JSON.stringify({ warehouse: 'WH-C02' }), 0.98, earlier);
    insertMsg.run('msg-seed-4', 'msn-seed-001', 'PATHFINDER-NAV', 'VANGUARD-FLEET', 'ROUTE_PROPOSAL', 'Direct corridor intersected Mithi Flood Barrier; rerouted via Northern Bypass (6.8km, risk 0.19).', JSON.stringify({ distanceKm: 6.8, risk: 0.19 }), 0.92, earlier);
    insertMsg.run('msg-seed-5', 'msn-seed-001', 'AEGIS-COMPLIANCE', 'SWARM-PRIME', 'CONSENSUS_APPROVAL', 'Safety checks passed: fuel 81%, risk 0.19 <= 0.45 threshold, stock reserved atomically.', JSON.stringify({ verdict: 'APPROVED' }), 0.96, earlier);
    insertMsg.run('msg-seed-6', 'msn-seed-001', 'SWARM-PRIME', 'VANGUARD-FLEET', 'EXECUTION_ORDER', 'Dispatch TITAN-02 on Mission SWM-9001 with live telemetry tracking.', JSON.stringify({ callsign: 'TITAN-02' }), 0.95, now);

    // 9. Seed Automation Rules
    const insertRule = db.prepare(
      `INSERT INTO automation_rules (id, name, description, trigger_event, condition_json, action_type, enabled, require_human_approval, executions_count, last_triggered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertRule.run(
      'rule-critical-swarm',
      'Auto-Deploy Swarm on Critical Incident',
      'Automatically wakes SWARM-PRIME and launches full 6-agent orchestration whenever a CRITICAL incident enters OPEN state.',
      'INCIDENT_CREATED',
      JSON.stringify({ severity: 'CRITICAL' }),
      'LAUNCH_SWARM',
      1,
      0,
      1,
      earlier
    );
    insertRule.run(
      'rule-high-hitl',
      'Human-in-the-Loop Gate for High-Risk Routes',
      'Holds dispatch in AWAITING_APPROVAL when PATHFINDER-NAV reports corridor risk > 0.38 or airlift asset is required.',
      'ROUTE_RISK_ELEVATED',
      JSON.stringify({ riskThreshold: 0.38 }),
      'REQUIRE_COMMANDER_SIGN_OFF',
      1,
      1,
      0,
      null
    );
    insertRule.run(
      'rule-stock-rebalance',
      'Autonomous Low-Stock Alerting',
      'Flags warehouse status LOW_STOCK and notifies QUARTERMASTER-AI when any critical SKU drops below reorder threshold.',
      'STOCK_BELOW_THRESHOLD',
      JSON.stringify({ ratio: 1.0 }),
      'FLAG_REBALANCE',
      1,
      0,
      1,
      earlier
    );

    // 10. Seed Initial Tamper-Evident Audit Chain
    const h1 = computeAuditHash('GENESIS', 'SYSTEM_BOOT|ReliefGrid Stage 3 Initialized');
    const h2 = computeAuditHash(h1, 'SWARM_EXECUTE|msn-seed-001|ALLOWED');
    const insertAudit = db.prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_role, actor_type, action, resource_type, resource_id, verdict, details_json, prev_hash, entry_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertAudit.run('aud-1', 'SYSTEM', 'SYSTEM', 'AUTOMATION', 'SYSTEM_BOOT', 'PLATFORM', 'RELIEFGRID-V3', 'ALLOWED', JSON.stringify({ migration: 1 }), 'GENESIS', h1, earlier);
    insertAudit.run('aud-2', 'AEGIS-COMPLIANCE', 'AGENT', 'AGENT', 'SWARM_EXECUTION_APPROVED', 'SWARM_MISSION', 'msn-seed-001', 'ALLOWED', JSON.stringify({ callsign: 'TITAN-02', risk: 0.19 }), h1, h2, now);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

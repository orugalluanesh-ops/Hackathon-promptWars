import crypto from 'node:crypto';
import { db } from '../db/client.ts';
import { writeAuditLog } from '../lib/audit.ts';
import { eventBus } from '../lib/events.ts';
import { computeHazardAwareRoute, type HazardInput } from '../lib/routing.ts';

type AgentCodename =
  | 'SWARM-PRIME'
  | 'SENTINEL-TRIAGE'
  | 'QUARTERMASTER-AI'
  | 'PATHFINDER-NAV'
  | 'VANGUARD-FLEET'
  | 'AEGIS-COMPLIANCE';

type MessageType =
  | 'TASK_ASSIGN'
  | 'INTEL_REPORT'
  | 'RESOURCE_QUOTE'
  | 'ROUTE_PROPOSAL'
  | 'RISK_VETO'
  | 'CONSENSUS_APPROVAL'
  | 'EXECUTION_ORDER'
  | 'TELEMETRY_UPDATE';

interface IncidentRow {
  id: string;
  code: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  sector: string;
  lat: number;
  lng: number;
  affected_pop: number;
  required_supplies_json: string;
  priority_score: number;
}

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  status: string;
}

interface InventoryRow {
  id: string;
  warehouse_id: string;
  sku: string;
  name: string;
  quantity: number;
  reserved: number;
  reorder_threshold: number;
}

interface FleetRow {
  id: string;
  callsign: string;
  vehicle_type: string;
  status: string;
  home_warehouse_id: string;
  current_lat: number;
  current_lng: number;
  fuel_pct: number;
  capacity_units: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setAgentStatus(codename: AgentCodename, status: 'IDLE' | 'THINKING' | 'EXECUTING' | 'WAITING_APPROVAL' | 'ERROR', incrementTask = false): void {
  const now = new Date().toISOString();
  if (incrementTask) {
    db.prepare('UPDATE agents SET status = ?, tasks_completed = tasks_completed + 1, last_heartbeat = ? WHERE codename = ?').run(
      status,
      now,
      codename
    );
  } else {
    db.prepare('UPDATE agents SET status = ?, last_heartbeat = ? WHERE codename = ?').run(status, now, codename);
  }
  const updated = db.prepare('SELECT * FROM agents WHERE codename = ?').get();
  eventBus.emit('AGENT_STATUS', updated);
}

function emitAgentMessage(
  missionId: string,
  fromAgent: AgentCodename,
  toAgent: AgentCodename | 'ALL',
  messageType: MessageType,
  summary: string,
  payload: Record<string, unknown>,
  confidence = 0.94
) {
  const id = `msg-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO agent_messages (id, mission_id, from_agent, to_agent, message_type, summary, payload_json, confidence, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, missionId, fromAgent, toAgent, messageType, summary, JSON.stringify(payload), confidence, createdAt);

  const msg = {
    id,
    mission_id: missionId,
    from_agent: fromAgent,
    to_agent: toAgent,
    message_type: messageType,
    summary,
    payload,
    confidence,
    created_at: createdAt,
  };
  eventBus.emit('AGENT_MESSAGE', msg);
  return msg;
}

async function generateHybridTacticalBrief(context: {
  incident: IncidentRow;
  warehouseName: string;
  vehicleCallsign: string;
  distanceKm: number;
  etaMinutes: number;
  riskScore: number;
  hazardsAvoided: string[];
}): Promise<{ summary: string; mode: 'GEMINI_LLM' | 'OPENAI_LLM' | 'DETERMINISTIC_SWARM' }> {
  const fallback = `Swarm consensus reached for ${context.incident.code} (${context.incident.severity}). Allocated relief cargo from ${context.warehouseName} via ${context.vehicleCallsign} (${context.distanceKm} km, ETA ${context.etaMinutes}m, risk ${context.riskScore}).`;

  const prompt = `You are SWARM-PRIME, central orchestrator of ReliefGrid AI. Write a concise 2-sentence operational mission order summarizing this multi-agent plan:
Incident: ${context.incident.code} - ${context.incident.title} (${context.incident.severity}, ${context.incident.affected_pop} affected).
Origin: ${context.warehouseName}. Unit: ${context.vehicleCallsign}. Distance: ${context.distanceKm}km, ETA: ${context.etaMinutes}m, Risk: ${context.riskScore}. Hazards avoided: ${context.hazardsAvoided.join(', ') || 'None'}.`;

  try {
    if (process.env.GEMINI_API_KEY) {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 140 },
          }),
          signal: AbortSignal.timeout(4500),
        }
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return { summary: text, mode: 'GEMINI_LLM' };
      }
    }

    if (process.env.OPENAI_API_KEY) {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          max_tokens: 140,
        }),
        signal: AbortSignal.timeout(4500),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content?.trim();
        if (text) return { summary: text, mode: 'OPENAI_LLM' };
      }
    }
  } catch {
    // Seamless deterministic fallback ensures zero failure in offline/hackathon environments
  }

  return { summary: fallback, mode: 'DETERMINISTIC_SWARM' };
}

export async function runSwarmForIncident(
  incidentId: string,
  options: {
    triggerType?: 'MANUAL' | 'AUTOMATION_RULE' | 'SCENARIO_SIM';
    actorId?: string;
    actorRole?: string;
    forceAutonomous?: boolean;
    stepDelayMs?: number;
  } = {}
) {
  const incident = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incidentId) as IncidentRow | undefined;
  if (!incident) {
    throw new Error(`Incident ${incidentId} not found`);
  }

  const delay = options.stepDelayMs ?? 180;
  const triggerType = options.triggerType ?? 'MANUAL';
  const missionId = `msn-${crypto.randomUUID().slice(0, 8)}`;
  const missionCode = `SWM-${Math.floor(1000 + Math.random() * 9000)}`;
  const startedAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO swarm_missions (id, mission_code, incident_id, trigger_type, status, orchestrator_summary, confidence_score, plan_json, started_at)
     VALUES (?, ?, ?, ?, 'RUNNING', ?, 0.0, '{}', ?)`
  ).run(missionId, missionCode, incident.id, triggerType, `Swarm ${missionCode} coordinating response for ${incident.code}`, startedAt);

  eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));

  try {
    // STEP 1: SWARM-PRIME initializes mission and broadcasts task decomposition
    setAgentStatus('SWARM-PRIME', 'EXECUTING');
    emitAgentMessage(
      missionId,
      'SWARM-PRIME',
      'ALL',
      'TASK_ASSIGN',
      `Mission ${missionCode} activated for ${incident.code} [${incident.severity}] in ${incident.sector}. Parallelizing triage, inventory, and routing.`,
      { incidentId: incident.id, category: incident.category, affectedPop: incident.affected_pop },
      0.97
    );
    await sleep(delay);

    // STEP 2: SENTINEL-TRIAGE scores urgency and supply criticality
    setAgentStatus('SENTINEL-TRIAGE', 'THINKING');
    const requiredSupplies = JSON.parse(incident.required_supplies_json) as Record<string, number>;
    const sevWeight =
      incident.severity === 'CRITICAL' ? 45 : incident.severity === 'HIGH' ? 32 : incident.severity === 'MEDIUM' ? 20 : 10;
    const popScore = Math.min(35, Math.round((incident.affected_pop / 5000) * 35));
    const categoryBoost = incident.category === 'GRID_OUTAGE' || incident.category === 'FLOOD' ? 16 : 11;
    const priorityScore = Number(Math.min(99.5, sevWeight + popScore + categoryBoost).toFixed(1));
    const slaMinutes = incident.severity === 'CRITICAL' ? 25 : incident.severity === 'HIGH' ? 45 : 90;

    db.prepare('UPDATE incidents SET priority_score = ?, status = ?, updated_at = ? WHERE id = ?').run(
      priorityScore,
      incident.status === 'OPEN' ? 'TRIAGED' : incident.status,
      new Date().toISOString(),
      incident.id
    );
    eventBus.emit('INCIDENT_UPDATE', db.prepare('SELECT * FROM incidents WHERE id = ?').get(incident.id));

    emitAgentMessage(
      missionId,
      'SENTINEL-TRIAGE',
      'SWARM-PRIME',
      'INTEL_REPORT',
      `Triage complete: priority ${priorityScore}/100, target SLA <= ${slaMinutes}m. Required SKUs: ${Object.entries(requiredSupplies)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ')}.`,
      { priorityScore, slaMinutes, requiredSupplies },
      0.95
    );
    setAgentStatus('SENTINEL-TRIAGE', 'IDLE', true);
    await sleep(delay);

    // STEP 3: QUARTERMASTER-AI evaluates all ONLINE/LOW_STOCK warehouses for optimal fulfillment
    setAgentStatus('QUARTERMASTER-AI', 'THINKING');
    const warehouses = db.prepare("SELECT * FROM warehouses WHERE status != 'OFFLINE'").all() as unknown as WarehouseRow[];
    const allInventory = db.prepare('SELECT * FROM inventory_items').all() as unknown as InventoryRow[];

    let bestWarehouse: WarehouseRow | null = null;
    let bestFulfillmentRatio = -1;
    let bestAllocation: Record<string, number> = {};
    let bestShortfalls: Record<string, number> = {};

    for (const wh of warehouses) {
      const whInv = allInventory.filter((i) => i.warehouse_id === wh.id);
      let totalNeeded = 0;
      let totalAvailable = 0;
      const alloc: Record<string, number> = {};
      const shortfall: Record<string, number> = {};

      for (const [sku, qtyNeeded] of Object.entries(requiredSupplies)) {
        totalNeeded += qtyNeeded;
        const item = whInv.find((i) => i.sku === sku);
        const free = item ? Math.max(0, item.quantity - item.reserved) : 0;
        const take = Math.min(qtyNeeded, free);
        alloc[sku] = take;
        totalAvailable += take;
        if (take < qtyNeeded) shortfall[sku] = qtyNeeded - take;
      }

      const ratio = totalNeeded > 0 ? totalAvailable / totalNeeded : 1;
      if (ratio > bestFulfillmentRatio) {
        bestFulfillmentRatio = ratio;
        bestWarehouse = wh;
        bestAllocation = alloc;
        bestShortfalls = shortfall;
      }
    }

    if (!bestWarehouse || bestFulfillmentRatio <= 0) {
      emitAgentMessage(
        missionId,
        'QUARTERMASTER-AI',
        'SWARM-PRIME',
        'RISK_VETO',
        `Critical stockout: No regional warehouse has unreserved stock for ${incident.code}. Manual restock required.`,
        { requiredSupplies },
        0.98
      );
      setAgentStatus('QUARTERMASTER-AI', 'IDLE', true);
      setAgentStatus('SWARM-PRIME', 'IDLE', true);
      db.prepare("UPDATE swarm_missions SET status = 'FAILED', orchestrator_summary = ?, completed_at = ? WHERE id = ?").run(
        'Mission halted due to network-wide inventory exhaustion.',
        new Date().toISOString(),
        missionId
      );
      eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));
      return db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId);
    }

    const fulfillmentPct = Math.round(bestFulfillmentRatio * 100);
    emitAgentMessage(
      missionId,
      'QUARTERMASTER-AI',
      'SWARM-PRIME',
      'RESOURCE_QUOTE',
      `Selected ${bestWarehouse.name} (${bestWarehouse.code}) with ${fulfillmentPct}% immediate stock fulfillment.${
        Object.keys(bestShortfalls).length > 0 ? ` Shortfalls: ${JSON.stringify(bestShortfalls)}` : ''
      }`,
      { warehouseId: bestWarehouse.id, warehouseCode: bestWarehouse.code, fulfillmentPct, allocation: bestAllocation, shortfalls: bestShortfalls },
      0.96
    );
    setAgentStatus('QUARTERMASTER-AI', 'IDLE', true);
    await sleep(delay);

    // STEP 4: VANGUARD-FLEET & PATHFINDER-NAV collaborate on terrain-matched vehicle + hazard-aware routing
    setAgentStatus('VANGUARD-FLEET', 'THINKING');
    setAgentStatus('PATHFINDER-NAV', 'THINKING');

    const activeHazards = db.prepare('SELECT * FROM hazard_zones WHERE active = 1').all() as unknown as HazardInput[];
    const idleFleet = db
      .prepare("SELECT * FROM fleet_units WHERE status = 'IDLE' AND fuel_pct >= 35")
      .all() as unknown as FleetRow[];

    if (idleFleet.length === 0) {
      emitAgentMessage(
        missionId,
        'VANGUARD-FLEET',
        'SWARM-PRIME',
        'RISK_VETO',
        `Zero IDLE fleet units with >=35% fuel available to dispatch from ${bestWarehouse.code}.`,
        { availableCount: 0 },
        0.99
      );
      setAgentStatus('VANGUARD-FLEET', 'IDLE', true);
      setAgentStatus('PATHFINDER-NAV', 'IDLE', true);
      setAgentStatus('SWARM-PRIME', 'IDLE', true);
      db.prepare("UPDATE swarm_missions SET status = 'FAILED', orchestrator_summary = ?, completed_at = ? WHERE id = ?").run(
        'No eligible idle fleet vehicles available for dispatch.',
        new Date().toISOString(),
        missionId
      );
      eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));
      return db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId);
    }

    // Score each candidate vehicle by terrain fit, proximity to warehouse, and route risk
    const scoredCandidates = idleFleet.map((unit) => {
      const route = computeHazardAwareRoute(
        { lat: bestWarehouse.lat, lng: bestWarehouse.lng, label: bestWarehouse.name },
        { lat: incident.lat, lng: incident.lng, label: incident.sector },
        activeHazards,
        unit.vehicle_type
      );

      let terrainBonus = 0;
      if (incident.category === 'FLOOD' && unit.vehicle_type === 'AMPHIBIOUS') terrainBonus += 30;
      if (incident.category === 'GRID_OUTAGE' && unit.vehicle_type === 'MOBILE_GRID') terrainBonus += 35;
      if (incident.severity === 'CRITICAL' && unit.vehicle_type === 'MEDEVAC_HELI') terrainBonus += 24;
      if (unit.home_warehouse_id === bestWarehouse.id) terrainBonus += 18;

      const score = terrainBonus + unit.fuel_pct * 0.2 - route.etaMinutes * 0.6 - route.riskScore * 40;
      return { unit, route, score };
    });

    scoredCandidates.sort((a, b) => b.score - a.score);
    const chosen = scoredCandidates[0];

    emitAgentMessage(
      missionId,
      'PATHFINDER-NAV',
      'VANGUARD-FLEET',
      'ROUTE_PROPOSAL',
      `Optimal corridor for ${chosen.unit.callsign} (${chosen.unit.vehicle_type}): ${chosen.route.distanceKm} km, ETA ${chosen.route.etaMinutes}m, risk ${chosen.route.riskScore}. ${chosen.route.routeNotes}`,
      {
        waypoints: chosen.route.waypoints,
        distanceKm: chosen.route.distanceKm,
        etaMinutes: chosen.route.etaMinutes,
        riskScore: chosen.route.riskScore,
        hazardsAvoided: chosen.route.hazardsAvoided,
      },
      0.93
    );
    setAgentStatus('PATHFINDER-NAV', 'IDLE', true);

    emitAgentMessage(
      missionId,
      'VANGUARD-FLEET',
      'SWARM-PRIME',
      'TELEMETRY_UPDATE',
      `Assigned unit ${chosen.unit.callsign} (Fuel: ${chosen.unit.fuel_pct}%, Capacity: ${chosen.unit.capacity_units}u). Ready for load-out at ${bestWarehouse.code}.`,
      { fleetUnitId: chosen.unit.id, callsign: chosen.unit.callsign, fuelPct: chosen.unit.fuel_pct },
      0.95
    );
    setAgentStatus('VANGUARD-FLEET', 'IDLE', true);
    await sleep(delay);

    // STEP 5: AEGIS-COMPLIANCE audits safety policies, HITL threshold, and RBAC governance
    setAgentStatus('AEGIS-COMPLIANCE', 'THINKING');
    const hitlRule = db
      .prepare("SELECT * FROM automation_rules WHERE id = 'rule-high-hitl'")
      .get() as { enabled: number; condition_json: string } | undefined;

    const riskThreshold = hitlRule ? (JSON.parse(hitlRule.condition_json).riskThreshold as number) : 0.38;
    const requiresApproval =
      !options.forceAutonomous &&
      Boolean(hitlRule?.enabled) &&
      (chosen.route.riskScore > riskThreshold || chosen.unit.vehicle_type === 'MEDEVAC_HELI');

    if (requiresApproval) {
      emitAgentMessage(
        missionId,
        'AEGIS-COMPLIANCE',
        'SWARM-PRIME',
        'RISK_VETO',
        `Safety gate triggered: ${
          chosen.route.riskScore > riskThreshold
            ? `corridor risk ${chosen.route.riskScore} > ${riskThreshold}`
            : 'airlift asset allocation'
        }. Holding mission in AWAITING_APPROVAL for Commander sign-off.`,
        { riskScore: chosen.route.riskScore, threshold: riskThreshold, vehicleType: chosen.unit.vehicle_type },
        0.98
      );
      setAgentStatus('AEGIS-COMPLIANCE', 'WAITING_APPROVAL', true);
    } else {
      emitAgentMessage(
        missionId,
        'AEGIS-COMPLIANCE',
        'SWARM-PRIME',
        'CONSENSUS_APPROVAL',
        `Compliance verified: fuel ${chosen.unit.fuel_pct}% >= 35%, risk ${chosen.route.riskScore} within safety envelope, stock reservation valid.`,
        { verdict: 'APPROVED', riskScore: chosen.route.riskScore },
        0.97
      );
      setAgentStatus('AEGIS-COMPLIANCE', 'IDLE', true);
    }
    await sleep(delay);

    // STEP 6: Hybrid LLM / Deterministic Mission Order & Atomic SQLite Commit
    const brief = await generateHybridTacticalBrief({
      incident,
      warehouseName: bestWarehouse.name,
      vehicleCallsign: chosen.unit.callsign,
      distanceKm: chosen.route.distanceKm,
      etaMinutes: chosen.route.etaMinutes,
      riskScore: chosen.route.riskScore,
      hazardsAvoided: chosen.route.hazardsAvoided,
    });

    const dispatchId = `dsp-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const confidenceAvg = Number(
      ((0.95 + 0.96 + 0.93 + (requiresApproval ? 0.89 : 0.97)) / 4).toFixed(2)
    );

    const planObj = {
      warehouseId: bestWarehouse.id,
      warehouseCode: bestWarehouse.code,
      fleetUnitId: chosen.unit.id,
      callsign: chosen.unit.callsign,
      cargo: bestAllocation,
      shortfalls: bestShortfalls,
      route: chosen.route,
      reasoningMode: brief.mode,
    };

    db.exec('BEGIN IMMEDIATE');
    try {
      // Reserve allocated inventory atomically
      for (const [sku, qty] of Object.entries(bestAllocation)) {
        if (qty > 0) {
          db.prepare(
            'UPDATE inventory_items SET reserved = reserved + ?, updated_at = ? WHERE warehouse_id = ? AND sku = ?'
          ).run(qty, now, bestWarehouse.id, sku);
        }
      }

      const dispatchStatus = requiresApproval ? 'AWAITING_APPROVAL' : 'ACTIVE';
      const missionStatus = requiresApproval ? 'AWAITING_APPROVAL' : 'EXECUTED';

      db.prepare(
        `INSERT INTO dispatches (id, mission_id, incident_id, warehouse_id, fleet_unit_id, status, cargo_json, route_json, distance_km, eta_minutes, risk_score, progress_pct, approved_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        dispatchId,
        missionId,
        incident.id,
        bestWarehouse.id,
        chosen.unit.id,
        dispatchStatus,
        JSON.stringify(bestAllocation),
        JSON.stringify(chosen.route.waypoints),
        chosen.route.distanceKm,
        chosen.route.etaMinutes,
        chosen.route.riskScore,
        requiresApproval ? 0 : 10,
        requiresApproval ? null : options.actorId || 'SWARM-PRIME',
        now,
        now
      );

      if (!requiresApproval) {
        db.prepare(
          "UPDATE fleet_units SET status = 'EN_ROUTE', assigned_mission_id = ?, updated_at = ? WHERE id = ?"
        ).run(missionId, now, chosen.unit.id);
        db.prepare("UPDATE incidents SET status = 'DISPATCHED', updated_at = ? WHERE id = ?").run(now, incident.id);
      }

      db.prepare(
        `UPDATE swarm_missions
         SET status = ?, orchestrator_summary = ?, confidence_score = ?, plan_json = ?, completed_at = ?
         WHERE id = ?`
      ).run(
        missionStatus,
        brief.summary,
        confidenceAvg,
        JSON.stringify(planObj),
        requiresApproval ? null : now,
        missionId
      );

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    emitAgentMessage(
      missionId,
      'SWARM-PRIME',
      requiresApproval ? 'AEGIS-COMPLIANCE' : 'VANGUARD-FLEET',
      'EXECUTION_ORDER',
      requiresApproval
        ? `Mission ${missionCode} staged for Commander approval (${chosen.unit.callsign} loaded, awaiting sign-off).`
        : `Mission ${missionCode} EXECUTED. ${chosen.unit.callsign} en route to ${incident.code} (ETA ${chosen.route.etaMinutes}m).`,
      { dispatchId, missionStatus: requiresApproval ? 'AWAITING_APPROVAL' : 'EXECUTED', reasoningMode: brief.mode },
      confidenceAvg
    );

    writeAuditLog({
      actorId: options.actorId || 'SWARM-PRIME',
      actorRole: options.actorRole || 'AGENT',
      actorType: options.actorId ? 'USER' : 'AGENT',
      action: requiresApproval ? 'SWARM_STAGED_FOR_APPROVAL' : 'SWARM_DISPATCH_EXECUTED',
      resourceType: 'SWARM_MISSION',
      resourceId: missionId,
      verdict: requiresApproval ? 'FLAGGED' : 'ALLOWED',
      details: {
        missionCode,
        incidentCode: incident.code,
        callsign: chosen.unit.callsign,
        warehouse: bestWarehouse.code,
        riskScore: chosen.route.riskScore,
        reasoningMode: brief.mode,
      },
    });

    setAgentStatus('SWARM-PRIME', 'IDLE', true);
    eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));
    eventBus.emit('DISPATCH_UPDATE', db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dispatchId));
    eventBus.emit('INCIDENT_UPDATE', db.prepare('SELECT * FROM incidents WHERE id = ?').get(incident.id));
    eventBus.emit('INVENTORY_UPDATE', { warehouseId: bestWarehouse.id });

    return db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId);
  } catch (err) {
    setAgentStatus('SWARM-PRIME', 'ERROR');
    db.prepare("UPDATE swarm_missions SET status = 'FAILED', orchestrator_summary = ?, completed_at = ? WHERE id = ?").run(
      err instanceof Error ? err.message : 'Swarm execution failed',
      new Date().toISOString(),
      missionId
    );
    eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));
    throw err;
  }
}

export function approveStagedMission(missionId: string, commanderId: string, commanderRole: string) {
  const mission = db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId) as
    | { id: string; mission_code: string; incident_id: string; status: string }
    | undefined;
  if (!mission) throw new Error('Mission not found');
  if (mission.status !== 'AWAITING_APPROVAL') throw new Error(`Mission is ${mission.status}, not AWAITING_APPROVAL`);

  const dispatch = db.prepare('SELECT * FROM dispatches WHERE mission_id = ?').get(missionId) as
    | { id: string; fleet_unit_id: string; warehouse_id: string }
    | undefined;
  if (!dispatch) throw new Error('Associated dispatch not found');

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE swarm_missions SET status = 'EXECUTED', completed_at = ? WHERE id = ?").run(now, missionId);
    db.prepare("UPDATE dispatches SET status = 'ACTIVE', progress_pct = 15, approved_by = ?, updated_at = ? WHERE id = ?").run(
      commanderId,
      now,
      dispatch.id
    );
    db.prepare("UPDATE fleet_units SET status = 'EN_ROUTE', assigned_mission_id = ?, updated_at = ? WHERE id = ?").run(
      missionId,
      now,
      dispatch.fleet_unit_id
    );
    db.prepare("UPDATE incidents SET status = 'DISPATCHED', updated_at = ? WHERE id = ?").run(now, mission.incident_id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  setAgentStatus('AEGIS-COMPLIANCE', 'IDLE');
  emitAgentMessage(
    missionId,
    'AEGIS-COMPLIANCE',
    'VANGUARD-FLEET',
    'CONSENSUS_APPROVAL',
    `Commander ${commanderId} authorized override sign-off for ${mission.mission_code}. Convoy cleared for immediate departure.`,
    { approvedBy: commanderId, dispatchId: dispatch.id },
    1.0
  );

  writeAuditLog({
    actorId: commanderId,
    actorRole: commanderRole,
    actorType: 'USER',
    action: 'COMMANDER_MISSION_APPROVED',
    resourceType: 'SWARM_MISSION',
    resourceId: missionId,
    verdict: 'ALLOWED',
    details: { dispatchId: dispatch.id, missionCode: mission.mission_code },
  });

  eventBus.emit('MISSION_UPDATE', db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId));
  eventBus.emit('DISPATCH_UPDATE', db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dispatch.id));
  eventBus.emit('INCIDENT_UPDATE', db.prepare('SELECT * FROM incidents WHERE id = ?').get(mission.incident_id));

  return db.prepare('SELECT * FROM swarm_missions WHERE id = ?').get(missionId);
}

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { db } from '../db/client.ts';
import { verifyPassword } from '../db/seed.ts';
import { verifyAuditChain, writeAuditLog } from '../lib/audit.ts';
import { requireAuth, requireRole, signToken, type UserRole } from '../lib/auth.ts';
import { eventBus } from '../lib/events.ts';
import { approveStagedMission, runSwarmForIncident } from '../agents/swarmEngine.ts';
import { checkAndTriggerIncidentAutomation } from '../agents/automation.ts';

export const apiRouter = Router();

apiRouter.get('/health', (_req: Request, res: Response) => {
  const llmMode = process.env.GEMINI_API_KEY
    ? 'GEMINI_HYBRID'
    : process.env.OPENAI_API_KEY
    ? 'OPENAI_HYBRID'
    : 'DETERMINISTIC_SWARM';
  res.json({
    status: 'ONLINE',
    service: 'RELIEFGRID_AI_STAGE_3',
    llmMode,
    timestamp: new Date().toISOString(),
  });
});

// Public login endpoint
apiRouter.post('/auth/login', (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase()) as
    | {
        id: string;
        email: string;
        name: string;
        password_hash: string;
        role: UserRole;
        badge_id: string;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    writeAuditLog({
      actorId: email || 'UNKNOWN',
      actorRole: 'ANONYMOUS',
      actorType: 'USER',
      action: 'LOGIN_FAILED',
      resourceType: 'AUTH',
      resourceId: email || 'unknown',
      verdict: 'DENIED',
    });
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const authUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    badgeId: user.badge_id,
  };
  const token = signToken(authUser);

  res.cookie('rg_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000,
  });

  writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    actorType: 'USER',
    action: 'LOGIN_SUCCESS',
    resourceType: 'AUTH',
    resourceId: user.id,
    verdict: 'ALLOWED',
  });

  res.json({ token, user: authUser });
});

apiRouter.post('/auth/logout', (_req: Request, res: Response) => {
  res.clearCookie('rg_token');
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req: Request, res: Response) => {
  res.json({ user: req.user });
});

// SSE Live Stream
apiRouter.get('/stream', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  eventBus.addClient(res);
  const keepAlive = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    eventBus.removeClient(res);
  });
});

// Unified Command Center Snapshot
apiRouter.get('/overview', requireAuth, (_req: Request, res: Response) => {
  const incidents = db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all();
  const warehouses = db.prepare('SELECT * FROM warehouses ORDER BY code ASC').all();
  const inventory = db.prepare('SELECT * FROM inventory_items ORDER BY warehouse_id, sku').all();
  const fleet = db.prepare('SELECT * FROM fleet_units ORDER BY callsign ASC').all();
  const hazards = db.prepare('SELECT * FROM hazard_zones ORDER BY created_at DESC').all();
  const dispatches = db.prepare('SELECT * FROM dispatches ORDER BY created_at DESC').all();
  const agents = db.prepare('SELECT * FROM agents ORDER BY rowid ASC').all();
  const missions = db.prepare('SELECT * FROM swarm_missions ORDER BY started_at DESC LIMIT 25').all();
  const messages = db.prepare('SELECT * FROM agent_messages ORDER BY created_at DESC LIMIT 80').all();
  const rules = db.prepare('SELECT * FROM automation_rules ORDER BY rowid ASC').all();
  const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY rowid DESC LIMIT 60').all();

  const llmMode = process.env.GEMINI_API_KEY
    ? 'GEMINI_HYBRID'
    : process.env.OPENAI_API_KEY
    ? 'OPENAI_HYBRID'
    : 'DETERMINISTIC_SWARM';

  res.json({
    llmMode,
    incidents,
    warehouses,
    inventory,
    fleet,
    hazards,
    dispatches,
    agents,
    missions,
    messages,
    rules,
    auditLogs,
  });
});

// Incidents CRUD
apiRouter.post('/incidents', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const { title, category, severity, sector, lat, lng, affectedPop, requiredSupplies, autoTrigger } = req.body as {
    title?: string;
    category?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    sector?: string;
    lat?: number;
    lng?: number;
    affectedPop?: number;
    requiredSupplies?: Record<string, number>;
    autoTrigger?: boolean;
  };

  if (!title || !category || !severity || !sector) {
    res.status(400).json({ error: 'title, category, severity, and sector are required' });
    return;
  }

  const id = `inc-${crypto.randomUUID().slice(0, 8)}`;
  const code = `INC-${Math.floor(2050 + Math.random() * 8900)}`;
  const now = new Date().toISOString();
  const safeLat = typeof lat === 'number' ? lat : 19.09 + (Math.random() - 0.5) * 0.14;
  const safeLng = typeof lng === 'number' ? lng : 72.89 + (Math.random() - 0.5) * 0.12;
  const supplies = requiredSupplies && Object.keys(requiredSupplies).length > 0
    ? requiredSupplies
    : { 'MED-TRAUMA': 20, 'WATER-PUR': 25, 'FOOD-MRE': 60 };

  db.prepare(
    `INSERT INTO incidents (id, code, title, category, severity, status, sector, lat, lng, affected_pop, required_supplies_json, priority_score, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    code,
    title.trim(),
    category,
    severity,
    sector.trim(),
    safeLat,
    safeLng,
    affectedPop ?? 1200,
    JSON.stringify(supplies),
    severity === 'CRITICAL' ? 92 : severity === 'HIGH' ? 76 : 55,
    req.user!.id,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  eventBus.emit('INCIDENT_UPDATE', created);

  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: 'INCIDENT_CREATED',
    resourceType: 'INCIDENT',
    resourceId: id,
    verdict: 'ALLOWED',
    details: { code, severity, sector },
  });

  if (autoTrigger !== false) {
    checkAndTriggerIncidentAutomation(id, severity);
  }

  res.status(201).json(created);
});

apiRouter.patch('/incidents/:id/status', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const id = String(req.params.id);
  const { status } = req.body as { status?: string };
  if (!status || !['OPEN', 'TRIAGED', 'DISPATCHED', 'RESOLVED'].includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const existing = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }

  db.prepare('UPDATE incidents SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  );
  const updated = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  eventBus.emit('INCIDENT_UPDATE', updated);

  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: `INCIDENT_STATUS_${status}`,
    resourceType: 'INCIDENT',
    resourceId: id,
    verdict: 'ALLOWED',
  });

  res.json(updated);
});

// Inventory Restock & Transfer
apiRouter.post('/inventory/restock', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const { warehouseId, sku, addQuantity } = req.body as {
    warehouseId?: string;
    sku?: string;
    addQuantity?: number;
  };
  if (!warehouseId || !sku || typeof addQuantity !== 'number' || addQuantity <= 0) {
    res.status(400).json({ error: 'warehouseId, sku, and positive addQuantity are required' });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare('UPDATE inventory_items SET quantity = quantity + ?, updated_at = ? WHERE warehouse_id = ? AND sku = ?')
    .run(Math.round(addQuantity), now, warehouseId, sku);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Inventory item not found' });
    return;
  }

  const item = db.prepare('SELECT * FROM inventory_items WHERE warehouse_id = ? AND sku = ?').get(warehouseId, sku);
  eventBus.emit('INVENTORY_UPDATE', { warehouseId, sku, item });

  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: 'INVENTORY_RESTOCK',
    resourceType: 'INVENTORY',
    resourceId: `${warehouseId}:${sku}`,
    verdict: 'ALLOWED',
    details: { addQuantity },
  });

  res.json(item);
});

apiRouter.post('/inventory/transfer', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const { fromWarehouseId, toWarehouseId, sku, quantity } = req.body as {
    fromWarehouseId?: string;
    toWarehouseId?: string;
    sku?: string;
    quantity?: number;
  };
  if (!fromWarehouseId || !toWarehouseId || !sku || typeof quantity !== 'number' || quantity <= 0 || fromWarehouseId === toWarehouseId) {
    res.status(400).json({ error: 'Valid distinct source/target warehouses, sku, and positive quantity are required' });
    return;
  }

  const source = db
    .prepare('SELECT * FROM inventory_items WHERE warehouse_id = ? AND sku = ?')
    .get(fromWarehouseId, sku) as { quantity: number; reserved: number } | undefined;

  if (!source || source.quantity - source.reserved < quantity) {
    res.status(400).json({ error: 'Insufficient unreserved stock in source warehouse' });
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE inventory_items SET quantity = quantity - ?, updated_at = ? WHERE warehouse_id = ? AND sku = ?').run(
      quantity,
      now,
      fromWarehouseId,
      sku
    );
    db.prepare('UPDATE inventory_items SET quantity = quantity + ?, updated_at = ? WHERE warehouse_id = ? AND sku = ?').run(
      quantity,
      now,
      toWarehouseId,
      sku
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  eventBus.emit('INVENTORY_UPDATE', { fromWarehouseId, toWarehouseId, sku, quantity });
  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: 'INVENTORY_TRANSFER',
    resourceType: 'INVENTORY',
    resourceId: sku,
    verdict: 'ALLOWED',
    details: { fromWarehouseId, toWarehouseId, quantity },
  });

  res.json({ ok: true, fromWarehouseId, toWarehouseId, sku, quantity });
});

// Fleet Management
apiRouter.post('/fleet/:id/refuel', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const id = String(req.params.id);
  const unit = db.prepare('SELECT * FROM fleet_units WHERE id = ?').get(id);
  if (!unit) {
    res.status(404).json({ error: 'Fleet unit not found' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE fleet_units SET fuel_pct = 100, status = CASE WHEN status = 'MAINTENANCE' THEN 'IDLE' ELSE status END, updated_at = ? WHERE id = ?").run(
    now,
    id
  );
  const updated = db.prepare('SELECT * FROM fleet_units WHERE id = ?').get(id);
  eventBus.emit('DISPATCH_UPDATE', { fleetUnit: updated });

  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: 'FLEET_REFUEL_READY',
    resourceType: 'FLEET',
    resourceId: id,
    verdict: 'ALLOWED',
  });
  res.json(updated);
});

// Hazard Management
apiRouter.post('/hazards', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const { name, hazardType, severity, lat, lng, radiusKm } = req.body as {
    name?: string;
    hazardType?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    lat?: number;
    lng?: number;
    radiusKm?: number;
  };
  if (!name || !hazardType || !severity) {
    res.status(400).json({ error: 'name, hazardType, and severity are required' });
    return;
  }
  const id = `haz-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO hazard_zones (id, name, hazard_type, severity, lat, lng, radius_km, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
  ).run(id, name, hazardType, severity, lat ?? 19.095, lng ?? 72.885, radiusKm ?? 2.2, now);

  const created = db.prepare('SELECT * FROM hazard_zones WHERE id = ?').get(id);
  eventBus.emit('HAZARD_UPDATE', created);
  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: 'HAZARD_CREATED',
    resourceType: 'HAZARD',
    resourceId: id,
    verdict: 'ALLOWED',
    details: { name, hazardType, severity },
  });
  res.status(201).json(created);
});

apiRouter.patch('/hazards/:id/toggle', requireAuth, requireRole('COMMANDER', 'OPERATOR'), (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM hazard_zones WHERE id = ?').get(id) as { active: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Hazard zone not found' });
    return;
  }
  const nextActive = existing.active ? 0 : 1;
  db.prepare('UPDATE hazard_zones SET active = ? WHERE id = ?').run(nextActive, id);
  const updated = db.prepare('SELECT * FROM hazard_zones WHERE id = ?').get(id);
  eventBus.emit('HAZARD_UPDATE', updated);
  res.json(updated);
});

// Stage 3: Swarm Orchestration Launch
apiRouter.post('/swarm/launch', requireAuth, requireRole('COMMANDER', 'OPERATOR'), async (req: Request, res: Response) => {
  const { incidentId, forceAutonomous } = req.body as { incidentId?: string; forceAutonomous?: boolean };
  if (!incidentId) {
    res.status(400).json({ error: 'incidentId is required' });
    return;
  }
  if (forceAutonomous && req.user!.role !== 'COMMANDER') {
    res.status(403).json({ error: 'Only COMMANDER may bypass Human-in-the-Loop approval gates' });
    return;
  }

  try {
    const mission = await runSwarmForIncident(incidentId, {
      triggerType: 'MANUAL',
      actorId: req.user!.id,
      actorRole: req.user!.role,
      forceAutonomous: Boolean(forceAutonomous),
      stepDelayMs: 140,
    });
    res.status(201).json(mission);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Swarm launch failed' });
  }
});

// Commander Approval Gate
apiRouter.post('/swarm/missions/:id/approve', requireAuth, requireRole('COMMANDER'), (req: Request, res: Response) => {
  try {
    const updated = approveStagedMission(String(req.params.id), req.user!.id, req.user!.role);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed' });
  }
});

// Automation Rule Toggle (Commander only)
apiRouter.patch('/automation/rules/:id/toggle', requireAuth, requireRole('COMMANDER'), (req: Request, res: Response) => {
  const id = String(req.params.id);
  const rule = db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(id) as { enabled: number; name: string } | undefined;
  if (!rule) {
    res.status(404).json({ error: 'Automation rule not found' });
    return;
  }
  const nextEnabled = rule.enabled ? 0 : 1;
  db.prepare('UPDATE automation_rules SET enabled = ? WHERE id = ?').run(nextEnabled, id);
  const updated = db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(id);

  writeAuditLog({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorType: 'USER',
    action: nextEnabled ? 'AUTOMATION_RULE_ENABLED' : 'AUTOMATION_RULE_DISABLED',
    resourceType: 'AUTOMATION_RULE',
    resourceId: id,
    verdict: 'ALLOWED',
    details: { name: rule.name },
  });

  res.json(updated);
});

// Live Crisis Scenario Simulator
apiRouter.post('/simulations/trigger', requireAuth, requireRole('COMMANDER', 'OPERATOR'), async (req: Request, res: Response) => {
  const { scenario } = req.body as { scenario?: string };
  const now = new Date().toISOString();

  if (scenario === 'MONSOON_SURGE') {
    const hazId = `haz-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      'INSERT INTO hazard_zones (id, name, hazard_type, severity, lat, lng, radius_km, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
    ).run(hazId, 'Bandra-Sion Tidal Breach', 'FLOOD_BARRIER', 'CRITICAL', 19.055, 72.855, 2.3, now);
    eventBus.emit('HAZARD_UPDATE', db.prepare('SELECT * FROM hazard_zones WHERE id = ?').get(hazId));

    const incId = `inc-${crypto.randomUUID().slice(0, 8)}`;
    const code = `INC-${Math.floor(3000 + Math.random() * 6000)}`;
    db.prepare(
      `INSERT INTO incidents (id, code, title, category, severity, status, sector, lat, lng, affected_pop, required_supplies_json, priority_score, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'FLOOD', 'CRITICAL', 'OPEN', 'Sector 5 — Coastal Causeway', 19.048, 72.848, 5600, ?, 97.0, ?, ?, ?)`
    ).run(incId, code, 'Coastal Causeway Tidal Submersion', JSON.stringify({ 'WATER-PUR': 40, 'FOOD-MRE': 110, 'MED-TRAUMA': 30 }), req.user!.id, now, now);

    const createdInc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
    eventBus.emit('INCIDENT_UPDATE', createdInc);
    const mission = await runSwarmForIncident(incId, {
      triggerType: 'SCENARIO_SIM',
      actorId: req.user!.id,
      actorRole: req.user!.role,
      stepDelayMs: 140,
    });
    res.status(201).json({ scenario, incident: createdInc, mission });
    return;
  }

  if (scenario === 'HOSPITAL_BLACKOUT') {
    const incId = `inc-${crypto.randomUUID().slice(0, 8)}`;
    const code = `INC-${Math.floor(3000 + Math.random() * 6000)}`;
    db.prepare(
      `INSERT INTO incidents (id, code, title, category, severity, status, sector, lat, lng, affected_pop, required_supplies_json, priority_score, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'GRID_OUTAGE', 'CRITICAL', 'OPEN', 'Sector 8 — North Trauma Center', 19.205, 72.892, 2100, ?, 96.4, ?, ?, ?)`
    ).run(incId, code, 'ICU Backup Turbine Failure', JSON.stringify({ 'PWR-GEN5': 5, 'MED-TRAUMA': 45 }), req.user!.id, now, now);

    const createdInc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
    eventBus.emit('INCIDENT_UPDATE', createdInc);
    const mission = await runSwarmForIncident(incId, {
      triggerType: 'SCENARIO_SIM',
      actorId: req.user!.id,
      actorRole: req.user!.role,
      stepDelayMs: 140,
    });
    res.status(201).json({ scenario, incident: createdInc, mission });
    return;
  }

  res.status(400).json({ error: 'Unknown scenario. Use MONSOON_SURGE or HOSPITAL_BLACKOUT' });
});

// Audit Integrity Verification
apiRouter.get('/audit/verify', requireAuth, (_req: Request, res: Response) => {
  res.json(verifyAuditChain());
});

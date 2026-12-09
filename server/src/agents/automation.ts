import { db } from '../db/client.ts';
import { writeAuditLog } from '../lib/audit.ts';
import { eventBus } from '../lib/events.ts';
import { runSwarmForIncident } from './swarmEngine.ts';

let tickerHandle: NodeJS.Timeout | null = null;

export function checkAndTriggerIncidentAutomation(incidentId: string, severity: string): void {
  const rule = db
    .prepare("SELECT * FROM automation_rules WHERE id = 'rule-critical-swarm' AND enabled = 1")
    .get() as { id: string; name: string } | undefined;

  if (!rule || severity !== 'CRITICAL') return;

  const now = new Date().toISOString();
  db.prepare('UPDATE automation_rules SET executions_count = executions_count + 1, last_triggered_at = ? WHERE id = ?').run(
    now,
    rule.id
  );

  eventBus.emit('AUTOMATION_TRIGGERED', {
    ruleId: rule.id,
    ruleName: rule.name,
    incidentId,
  });

  writeAuditLog({
    actorId: rule.id,
    actorRole: 'AUTOMATION',
    actorType: 'AUTOMATION',
    action: 'AUTO_TRIGGER_SWARM',
    resourceType: 'INCIDENT',
    resourceId: incidentId,
    verdict: 'ALLOWED',
    details: { ruleName: rule.name, severity },
  });

  // Run autonomously in background without blocking HTTP response
  void runSwarmForIncident(incidentId, {
    triggerType: 'AUTOMATION_RULE',
    stepDelayMs: 220,
  }).catch((err) => {
    console.error('[Automation] Auto-swarm error:', err);
  });
}

export function advanceActiveTelemetryTick(): void {
  const activeDispatches = db
    .prepare("SELECT * FROM dispatches WHERE status = 'ACTIVE'")
    .all() as Array<{
    id: string;
    mission_id: string | null;
    incident_id: string;
    warehouse_id: string;
    fleet_unit_id: string;
    cargo_json: string;
    route_json: string;
    progress_pct: number;
  }>;

  const now = new Date().toISOString();

  for (const dsp of activeDispatches) {
    const nextProgress = Math.min(100, dsp.progress_pct + 12);
    const waypoints = JSON.parse(dsp.route_json) as Array<{ lat: number; lng: number }>;

    if (waypoints.length >= 2) {
      const ratio = nextProgress / 100;
      const segTotal = waypoints.length - 1;
      const scaled = ratio * segTotal;
      const idx = Math.min(segTotal - 1, Math.floor(scaled));
      const localT = scaled - idx;
      const a = waypoints[idx];
      const b = waypoints[idx + 1];
      const lat = Number((a.lat + (b.lat - a.lat) * localT).toFixed(5));
      const lng = Number((a.lng + (b.lng - a.lng) * localT).toFixed(5));

      db.prepare('UPDATE fleet_units SET current_lat = ?, current_lng = ?, fuel_pct = MAX(15, fuel_pct - 1), updated_at = ? WHERE id = ?').run(
        lat,
        lng,
        now,
        dsp.fleet_unit_id
      );
    }

    if (nextProgress >= 100) {
      // Complete delivery: finalize inventory deduction, mark dispatch COMPLETED, incident RESOLVED, fleet IDLE
      const cargo = JSON.parse(dsp.cargo_json) as Record<string, number>;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [sku, qty] of Object.entries(cargo)) {
          if (qty > 0) {
            db.prepare(
              'UPDATE inventory_items SET quantity = MAX(0, quantity - ?), reserved = MAX(0, reserved - ?), updated_at = ? WHERE warehouse_id = ? AND sku = ?'
            ).run(qty, qty, now, dsp.warehouse_id, sku);
          }
        }
        db.prepare("UPDATE dispatches SET status = 'COMPLETED', progress_pct = 100, updated_at = ? WHERE id = ?").run(now, dsp.id);
        db.prepare("UPDATE fleet_units SET status = 'IDLE', assigned_mission_id = NULL, updated_at = ? WHERE id = ?").run(now, dsp.fleet_unit_id);
        db.prepare("UPDATE incidents SET status = 'RESOLVED', updated_at = ? WHERE id = ?").run(now, dsp.incident_id);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('[TelemetryTick] Delivery completion error:', err);
      }

      eventBus.emit('DISPATCH_UPDATE', db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dsp.id));
      eventBus.emit('INCIDENT_UPDATE', db.prepare('SELECT * FROM incidents WHERE id = ?').get(dsp.incident_id));
      eventBus.emit('INVENTORY_UPDATE', { warehouseId: dsp.warehouse_id });
    } else {
      db.prepare('UPDATE dispatches SET progress_pct = ?, updated_at = ? WHERE id = ?').run(nextProgress, now, dsp.id);
      eventBus.emit('DISPATCH_UPDATE', db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dsp.id));
    }
  }

  // Update warehouse low-stock statuses automatically
  const lowRule = db.prepare("SELECT enabled FROM automation_rules WHERE id = 'rule-stock-rebalance'").get() as
    | { enabled: number }
    | undefined;
  if (lowRule?.enabled) {
    const warehouses = db.prepare('SELECT id, status FROM warehouses').all() as Array<{ id: string; status: string }>;
    for (const wh of warehouses) {
      if (wh.status === 'OFFLINE') continue;
      const items = db.prepare('SELECT quantity, reorder_threshold FROM inventory_items WHERE warehouse_id = ?').all(wh.id) as Array<{
        quantity: number;
        reorder_threshold: number;
      }>;
      const anyLow = items.some((i) => i.quantity <= i.reorder_threshold);
      const targetStatus = anyLow ? 'LOW_STOCK' : 'ONLINE';
      if (wh.status !== targetStatus) {
        db.prepare('UPDATE warehouses SET status = ?, updated_at = ? WHERE id = ?').run(targetStatus, now, wh.id);
        eventBus.emit('INVENTORY_UPDATE', { warehouseId: wh.id });
      }
    }
  }
}

export function startAutomationLoop(intervalMs = 6000): void {
  if (tickerHandle) return;
  tickerHandle = setInterval(() => {
    try {
      advanceActiveTelemetryTick();
    } catch (err) {
      console.error('[AutomationLoop] Tick error:', err);
    }
  }, intervalMs);
}

export function stopAutomationLoop(): void {
  if (tickerHandle) {
    clearInterval(tickerHandle);
    tickerHandle = null;
  }
}

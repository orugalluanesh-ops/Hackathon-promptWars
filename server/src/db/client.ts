import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'reliefgrid-data')
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.RELIEFGRID_DB_PATH || path.join(DATA_DIR, 'reliefgrid.db');

export const db = new DatabaseSync(DB_PATH);

// Enable WAL and foreign keys for concurrency & relational integrity
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_reliefgrid_stages_1_to_3',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('COMMANDER','OPERATOR','AUDITOR')),
        badge_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL CHECK(severity IN ('CRITICAL','HIGH','MEDIUM','LOW')),
        status TEXT NOT NULL CHECK(status IN ('OPEN','TRIAGED','DISPATCHED','RESOLVED')),
        sector TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        affected_pop INTEGER NOT NULL DEFAULT 0,
        required_supplies_json TEXT NOT NULL,
        priority_score REAL NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS warehouses (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        region TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('ONLINE','CONGESTED','LOW_STOCK','OFFLINE')),
        capacity_pct INTEGER NOT NULL DEFAULT 65,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_items (
        id TEXT PRIMARY KEY,
        warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        unit TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 0,
        reserved INTEGER NOT NULL DEFAULT 0,
        reorder_threshold INTEGER NOT NULL DEFAULT 50,
        updated_at TEXT NOT NULL,
        UNIQUE(warehouse_id, sku)
      );

      CREATE TABLE IF NOT EXISTS fleet_units (
        id TEXT PRIMARY KEY,
        callsign TEXT NOT NULL UNIQUE,
        vehicle_type TEXT NOT NULL CHECK(vehicle_type IN ('CARGO_TRUCK','MEDEVAC_HELI','AMPHIBIOUS','MOBILE_GRID')),
        status TEXT NOT NULL CHECK(status IN ('IDLE','EN_ROUTE','DELIVERING','MAINTENANCE')),
        home_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
        current_lat REAL NOT NULL,
        current_lng REAL NOT NULL,
        fuel_pct INTEGER NOT NULL DEFAULT 100,
        capacity_units INTEGER NOT NULL DEFAULT 500,
        assigned_mission_id TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hazard_zones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        hazard_type TEXT NOT NULL,
        severity TEXT NOT NULL CHECK(severity IN ('CRITICAL','HIGH','MEDIUM')),
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        radius_km REAL NOT NULL DEFAULT 4,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS swarm_missions (
        id TEXT PRIMARY KEY,
        mission_code TEXT NOT NULL UNIQUE,
        incident_id TEXT NOT NULL REFERENCES incidents(id),
        trigger_type TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('RUNNING','AWAITING_APPROVAL','EXECUTED','FAILED','VETOED')),
        orchestrator_summary TEXT NOT NULL,
        confidence_score REAL NOT NULL DEFAULT 0,
        plan_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS dispatches (
        id TEXT PRIMARY KEY,
        mission_id TEXT REFERENCES swarm_missions(id),
        incident_id TEXT NOT NULL REFERENCES incidents(id),
        warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
        fleet_unit_id TEXT NOT NULL REFERENCES fleet_units(id),
        status TEXT NOT NULL CHECK(status IN ('PLANNED','AWAITING_APPROVAL','ACTIVE','COMPLETED','ABORTED')),
        cargo_json TEXT NOT NULL,
        route_json TEXT NOT NULL,
        distance_km REAL NOT NULL,
        eta_minutes INTEGER NOT NULL,
        risk_score REAL NOT NULL,
        progress_pct INTEGER NOT NULL DEFAULT 0,
        approved_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        codename TEXT NOT NULL UNIQUE,
        role_title TEXT NOT NULL,
        specialty TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('IDLE','THINKING','EXECUTING','WAITING_APPROVAL','ERROR')),
        model_mode TEXT NOT NULL,
        tasks_completed INTEGER NOT NULL DEFAULT 0,
        confidence_avg REAL NOT NULL DEFAULT 0.94,
        last_heartbeat TEXT NOT NULL,
        config_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL REFERENCES swarm_missions(id) ON DELETE CASCADE,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        message_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.9,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automation_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        trigger_event TEXT NOT NULL,
        condition_json TEXT NOT NULL,
        action_type TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        require_human_approval INTEGER NOT NULL DEFAULT 0,
        executions_count INTEGER NOT NULL DEFAULT 0,
        last_triggered_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        actor_type TEXT NOT NULL CHECK(actor_type IN ('USER','AGENT','AUTOMATION')),
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK(verdict IN ('ALLOWED','DENIED','FLAGGED')),
        details_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status, severity);
      CREATE INDEX IF NOT EXISTS idx_inventory_wh ON inventory_items(warehouse_id);
      CREATE INDEX IF NOT EXISTS idx_dispatches_status ON dispatches(status);
      CREATE INDEX IF NOT EXISTS idx_agent_msgs_mission ON agent_messages(mission_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    `,
  },
];

export function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[];
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const m of MIGRATIONS) {
    if (!applied.has(m.version)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(m.sql);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          m.version,
          m.name,
          new Date().toISOString()
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  }
}

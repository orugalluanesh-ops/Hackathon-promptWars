import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

// Use an isolated verification database so dev/prod data stays clean
const testDbPath = path.resolve(process.cwd(), 'data', 'verify-test.db');
for (const ext of ['', '-wal', '-shm']) {
  if (fs.existsSync(testDbPath + ext)) fs.unlinkSync(testDbPath + ext);
}
process.env.RELIEFGRID_DB_PATH = testDbPath;

const { runMigrations } = await import('./db/client.ts');
const { seedIfEmpty } = await import('./db/seed.ts');
const { apiRouter } = await import('./routes/api.ts');
const { advanceActiveTelemetryTick } = await import('./agents/automation.ts');

runMigrations();
seedIfEmpty();

const app = express();
app.use(express.json());
app.use('/api', apiRouter);

const server = app.listen(0);
const address = server.address();
assert(address && typeof address === 'object');
const baseUrl = `http://127.0.0.1:${address.port}/api`;

async function call(pathUrl: string, opts: RequestInit = {}, token?: string) {
  const headers = new Headers(opts.headers || {});
  if (opts.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${baseUrl}${pathUrl}`, { ...opts, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

try {
  // 1. Health check
  const health = await call('/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ONLINE');

  // 2. Unauthenticated request blocked
  const unauth = await call('/overview');
  assert.equal(unauth.status, 401);

  // 3. Login as Auditor (read-only) and verify RBAC blocks mutations
  const audLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'auditor@reliefgrid.ai', password: 'Auditor@2026' }),
  });
  assert.equal(audLogin.status, 200);
  const audToken = audLogin.body.token as string;

  const audCreateInc = await call(
    '/incidents',
    {
      method: 'POST',
      body: JSON.stringify({ title: 'Blocked', category: 'FLOOD', severity: 'HIGH', sector: 'S1' }),
    },
    audToken
  );
  assert.equal(audCreateInc.status, 403);

  // 4. Login as Operator and verify Operator cannot bypass HITL or toggle automation rules
  const opsLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'operator@reliefgrid.ai', password: 'Operator@2026' }),
  });
  assert.equal(opsLogin.status, 200);
  const opsToken = opsLogin.body.token as string;

  const opsRuleToggle = await call('/automation/rules/rule-critical-swarm/toggle', { method: 'PATCH' }, opsToken);
  assert.equal(opsRuleToggle.status, 403);

  // 5. Login as Commander and execute full Swarm lifecycle + scenario simulation + audit verification
  const cmdLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'commander@reliefgrid.ai', password: 'Commander@2026' }),
  });
  assert.equal(cmdLogin.status, 200);
  const cmdToken = cmdLogin.body.token as string;

  const overview1 = await call('/overview', {}, cmdToken);
  assert.equal(overview1.status, 200);
  assert.equal(overview1.body.agents.length, 6);
  assert.equal(overview1.body.warehouses.length, 4);

  // Launch Swarm on seeded OPEN incident inc-2
  const swarmRes = await call(
    '/swarm/launch',
    { method: 'POST', body: JSON.stringify({ incidentId: 'inc-2', forceAutonomous: false }) },
    cmdToken
  );
  assert.equal(swarmRes.status, 201);
  const missionId = swarmRes.body.id as string;

  if (swarmRes.body.status === 'AWAITING_APPROVAL') {
    const appRes = await call(`/swarm/missions/${missionId}/approve`, { method: 'POST' }, cmdToken);
    assert.equal(appRes.status, 200);
    assert.equal(appRes.body.status, 'EXECUTED');
  } else {
    assert.equal(swarmRes.body.status, 'EXECUTED');
  }

  // Trigger Scenario Simulation
  const simRes = await call(
    '/simulations/trigger',
    { method: 'POST', body: JSON.stringify({ scenario: 'MONSOON_SURGE' }) },
    cmdToken
  );
  assert.equal(simRes.status, 201);
  assert.ok(simRes.body.incident.id);
  assert.ok(simRes.body.mission.id);

  // Advance telemetry ticks until delivery completes
  for (let i = 0; i < 10; i++) {
    advanceActiveTelemetryTick();
  }

  // Verify tamper-evident SHA-256 audit chain integrity
  const auditRes = await call('/audit/verify', {}, cmdToken);
  assert.equal(auditRes.status, 200);
  assert.equal(auditRes.body.valid, true);
  assert.ok(auditRes.body.total >= 6);

  console.log('ALL VERIFICATION CHECKS PASSED:', {
    auditBlocksVerified: auditRes.body.total,
    auditChainValid: auditRes.body.valid,
    swarmMissionId: missionId,
    scenarioIncident: simRes.body.incident.code,
  });
} finally {
  server.close();
  // Close DB cleanly before removing temp test file
  const { db } = await import('./db/client.ts');
  db.close();
  for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(testDbPath + ext)) fs.unlinkSync(testDbPath + ext);
  }
}

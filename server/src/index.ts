import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { runMigrations } from './db/client.ts';
import { seedIfEmpty } from './db/seed.ts';
import { apiRouter } from './routes/api.ts';
import { startAutomationLoop } from './agents/automation.ts';

const PORT = Number(process.env.PORT || 4000);

runMigrations();
seedIfEmpty();

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/api', apiRouter);

// Serve built frontend in production when dist/ exists
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const intervalMs = Number(process.env.AUTO_SWARM_INTERVAL_MS || 6000);
startAutomationLoop(intervalMs);

app.listen(PORT, () => {
  console.log(`[ReliefGrid AI] Stage 3 Control Server running on http://localhost:${PORT}`);
});

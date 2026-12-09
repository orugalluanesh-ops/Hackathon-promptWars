import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { runMigrations } from './db/client.ts';
import { seedIfEmpty } from './db/seed.ts';
import { apiRouter } from './routes/api.ts';
import { advanceActiveTelemetryTick } from './agents/automation.ts';

runMigrations();
seedIfEmpty();

export const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// In serverless environments (Vercel), advance active convoy telemetry on overview polls (throttled)
let lastServerlessTick = 0;
app.use('/api/overview', (_req, _res, next) => {
  if (process.env.VERCEL) {
    const now = Date.now();
    if (now - lastServerlessTick >= 5000) {
      lastServerlessTick = now;
      try {
        advanceActiveTelemetryTick();
      } catch {
        // Ignore transient tick errors
      }
    }
  }
  next();
});

app.use('/api', apiRouter);

// Serve built frontend in local production when dist/ exists
const distDir = path.resolve(process.cwd(), 'dist');
if (!process.env.VERCEL && fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

export default app;

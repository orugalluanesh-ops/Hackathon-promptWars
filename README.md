# RELIEFGRID AI — Stage 3: Multi-Agent AI Swarm & Autonomous Control Center

ReliefGrid AI is an intelligent disaster-response and supply-chain orchestration platform built with **React 19 + TypeScript + Tailwind CSS**, **Express + Node 26 native SQLite (`node:sqlite`)**, **Server-Sent Events (SSE)**, **RBAC + SHA-256 tamper-evident audit logging**, and a **6-agent autonomous AI Swarm**.

## Architecture Highlights

- **6 Specialized AI Agents (`server/src/agents/swarmEngine.ts`)**:
  - `SWARM-PRIME` — Central mission orchestrator & consensus synthesis
  - `SENTINEL-TRIAGE` — Urgency scoring, SLA windows & supply criticality
  - `QUARTERMASTER-AI` — Multi-warehouse optimization & atomic inventory reservation
  - `PATHFINDER-NAV` — Haversine + hazard-avoidance bypass routing (`server/src/lib/routing.ts`)
  - `VANGUARD-FLEET` — Terrain-matched vehicle assignment & fuel gating
  - `AEGIS-COMPLIANCE` — Policy enforcement, Human-in-the-Loop (HITL) risk gates, and SHA-256 audit logging
- **Hybrid LLM + Deterministic Swarm Execution**: Uses `GEMINI_API_KEY` or `OPENAI_API_KEY` when configured in `.env`, with a zero-failure deterministic multi-agent fallback for offline or hackathon demo environments.
- **Role-Based Access Control (RBAC)**:
  - `COMMANDER` (`commander@reliefgrid.ai` / `Commander@2026`): Full override, HITL approvals, automation rule control
  - `OPERATOR` (`operator@reliefgrid.ai` / `Operator@2026`): Incident creation, Swarm launch, hazard injection, stock & fleet ops
  - `AUDITOR` (`auditor@reliefgrid.ai` / `Auditor@2026`): Read-only telemetry & SHA-256 audit chain verification

## Quick Start

```bash
npm install
npm run dev
```

Or run the production build served by Express on port `4000`:

```bash
npm run build
npm start
```

Verify types, build, and API/Swarm/RBAC/Audit tests:

```bash
npx tsc --noEmit
npm run build
npm run test:api
```

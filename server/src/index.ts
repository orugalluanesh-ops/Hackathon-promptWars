import { app } from './app.ts';
import { startAutomationLoop } from './agents/automation.ts';

const PORT = Number(process.env.PORT || 4000);
const intervalMs = Number(process.env.AUTO_SWARM_INTERVAL_MS || 6000);

startAutomationLoop(intervalMs);

app.listen(PORT, () => {
  console.log(`[ReliefGrid AI] Stage 3 Control Server running on http://localhost:${PORT}`);
});

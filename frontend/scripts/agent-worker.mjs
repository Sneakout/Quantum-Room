const baseUrl = process.env.APP_URL || "http://localhost:3000";
const secret = process.env.INTEGRATION_WORKER_SECRET;
const intervalMs = Math.max(10_000, Number(process.env.AGENT_WORKER_INTERVAL_MS || 30_000));
if (!secret) throw new Error("INTEGRATION_WORKER_SECRET is not configured.");
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopped = true; });
async function tick() {
  try {
    const response = await fetch(`${baseUrl}/api/integrations/agent-worker`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25_000) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `Worker returned ${response.status}.`);
    console.log(new Date().toISOString(), JSON.stringify(body));
  } catch (error) { console.error(new Date().toISOString(), error instanceof Error ? error.message : "Worker failed."); }
}
while (!stopped) { await tick(); await new Promise(resolve => setTimeout(resolve, intervalMs)); }

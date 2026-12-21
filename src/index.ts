import { config } from './config.js';
import { seed } from './db/seed.js';
import { createApp } from './http/app.js';
import { startSimulator } from './domain/orders.js';

async function main() {
  const counts = await seed(); // migrate + upsert dataset (idempotent)
  console.log(`catalogue ready: ${counts.restaurants} restaurants, ${counts.dishes} dishes`);
  startSimulator();
  createApp().listen(config.port, () => {
    console.log(`Twiggy listening on :${config.port}  (MCP: ${config.publicBaseUrl}/mcp)`);
  });
}
main().catch((e) => { console.error(e); process.exit(1); });

// Vercel entry point. Every API request (/api/*, /mcp, /health) is rewritten here by vercel.json and handled by
// the same Express app that `npm start` runs. The website itself is served as static files from web/dist.
// `npm run build` compiles src/ to dist/ before Vercel bundles this function.
import { createApp } from '../dist/src/http/app.js';

export default createApp();

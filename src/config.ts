import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: num(process.env.PORT, 3000),
  databaseUrl: (process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/twiggy').trim(), // pasted or piped values may end in a newline
  // Render provides RENDER_EXTERNAL_URL and Vercel VERCEL_PROJECT_PRODUCTION_URL (no scheme), so PUBLIC_BASE_URL is optional there.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')
    || `http://localhost:${num(process.env.PORT, 3000)}`).replace(/\/$/, ''),
  // True on Vercel: requests run as functions, so nothing may rely on in-process timers or memory shared between requests.
  serverless: !!process.env.VERCEL || process.env.SERVERLESS === 'true',
  llm: {
    baseUrl: process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKey: (process.env.LLM_API_KEY ?? '').trim(),
    model: process.env.LLM_MODEL ?? 'gemini-3.5-flash-lite',
    // Used in order when the main model's daily quota runs out. Set LLM_FALLBACK_MODELS= (empty) to disable.
    fallbackModels: (process.env.LLM_FALLBACK_MODELS ?? (/googleapis/.test(process.env.LLM_BASE_URL ?? 'googleapis') ? 'gemini-3.1-flash-lite,gemini-3.5-flash' : '')).split(',').map((m) => m.trim()).filter(Boolean),
    priceInPerM: num(process.env.LLM_PRICE_INPUT_PER_M, 0.3),
    priceOutPerM: num(process.env.LLM_PRICE_OUTPUT_PER_M, 2.5),
  },
  simStepSeconds: num(process.env.SIM_STEP_SECONDS, 20),
  // Live order updates (/api/orders/events) end after this many seconds and the browser reconnects; 0 = never.
  // Vercel functions stop at 300 s, so close well before that there.
  sseMaxSeconds: num(process.env.SSE_MAX_SECONDS, process.env.VERCEL ? 240 : 0),
  confirmationTtlSeconds: num(process.env.CONFIRMATION_TTL_SECONDS, 600),
  highValueThreshold: num(process.env.HIGH_VALUE_THRESHOLD, 2000),
  evalTokenEnabled: (process.env.EVAL_TOKEN_ENABLED ?? 'true') !== 'false',
};

import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: num(process.env.PORT, 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/twiggy',
  // Render provides RENDER_EXTERNAL_URL, so PUBLIC_BASE_URL is optional there.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${num(process.env.PORT, 3000)}`).replace(/\/$/, ''),
  llm: {
    baseUrl: process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'gemini-3.5-flash-lite',
    // Used in order when the main model's daily quota runs out. Set LLM_FALLBACK_MODELS= (empty) to disable.
    fallbackModels: (process.env.LLM_FALLBACK_MODELS ?? (/googleapis/.test(process.env.LLM_BASE_URL ?? 'googleapis') ? 'gemini-3.1-flash-lite,gemini-3.5-flash' : '')).split(',').map((m) => m.trim()).filter(Boolean),
    priceInPerM: num(process.env.LLM_PRICE_INPUT_PER_M, 0.3),
    priceOutPerM: num(process.env.LLM_PRICE_OUTPUT_PER_M, 2.5),
  },
  simStepSeconds: num(process.env.SIM_STEP_SECONDS, 20),
  confirmationTtlSeconds: num(process.env.CONFIRMATION_TTL_SECONDS, 600),
  highValueThreshold: num(process.env.HIGH_VALUE_THRESHOLD, 2000),
  evalTokenEnabled: (process.env.EVAL_TOKEN_ENABLED ?? 'true') !== 'false',
};

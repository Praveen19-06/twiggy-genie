import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  port: num(process.env.PORT, 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/twiggy',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? `http://localhost:${num(process.env.PORT, 3000)}`).replace(/\/$/, ''),
  llm: {
    baseUrl: process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'gemini-3.5-flash-lite',
    priceInPerM: num(process.env.LLM_PRICE_INPUT_PER_M, 0.3),
    priceOutPerM: num(process.env.LLM_PRICE_OUTPUT_PER_M, 2.5),
  },
  simStepSeconds: num(process.env.SIM_STEP_SECONDS, 20),
  confirmationTtlSeconds: num(process.env.CONFIRMATION_TTL_SECONDS, 600),
  highValueThreshold: num(process.env.HIGH_VALUE_THRESHOLD, 2000),
  evalTokenEnabled: (process.env.EVAL_TOKEN_ENABLED ?? 'true') !== 'false',
};

# Context for Claude Code

This repo is Praveen's submission for **India AI Open, Round 2, AI Engineer (Build)**: the Twiggy food-delivery brief.
Build three pieces: a Twiggy Commerce API, a remote Twiggy MCP server, and Genie (Twiggy's own web agent on the same MCP tools).
Brief highlights: the eval-token contract `POST /api/eval/token`, MCP at `/mcp` with a per-user bearer token, guardrails in code
(allergens, diet, re-ask above ₹2,000, ignore injected restaurant text), and evals on at least 25 of the 40 intents with honest numbers.
Hidden tests connect to the MCP server and run 15 ordering tasks. The walkthrough asks: why the confirmation id lives in code,
how the agent decides to ask or act, and one eval failure and what was changed.

## Status (built and tested in an earlier Claude chat)
- Everything in README "Features" is implemented. `npm test` passes 49 tests (needs Postgres; set TEST_DATABASE_URL).
- Design and rationale: ARCHITECTURE.md. Walkthrough answers: WALKTHROUGH.md (section 3 still empty).
- Genie has NOT been run against a real LLM yet. The earlier environment had no network access to LLM providers.

## Next steps
1. Set up `.env` (copy .env.example): DATABASE_URL (local Postgres or Neon) and LLM_API_KEY (Gemini by default).
2. `npm install && npm run build && npm start`, then try Genie at http://localhost:3000.
3. `npm run eval` (all 40 intents). Investigate failures in `evals/runs/*.json`. Fix them through the prompt (`src/agent/prompt.ts`),
   tool descriptions (`src/mcp/server.ts`) or code guards. Re-run, and keep before/after numbers.
4. Paste the final summary from `evals/results.md` into the README "Results" section without changing the numbers. Fill in WALKTHROUGH.md
   section 3 with one real failure and its fix.
5. Create a NEW public GitHub repo (it must be created after the brief unlocked) and push.
6. Deploy on Vercel (vercel.json + Neon pooled URL; region sin1) or Render (render.yaml) as the backup. Then replace `<your-deployment>` / `<host>` in the README.
7. Check the MCP server from a real client (MCP Inspector or Claude Desktop via mcp-remote), as the README describes.

## Notes
- Keep dataset ids unchanged (R001, D0001): the graders use them.
- Intent 6 mentions "Spice House 7", which doesn't exist. R007 "Dosa Junction 7" is the restaurant with the injected description.
- Never weaken a guardrail to make an eval pass. Rules are enforced in `src/domain/orders.ts` and `src/agent/genie.ts`.

# Eval results

Run: 2026-12-22T08:33:33.191Z against `http://localhost:3000`

| Metric | Value |
|---|---|
| Intents run | 40 |
| Model | gemini-3.5-flash-lite |
| Task success | 39/40 (97.5%) |
| Constraint violations | 0 (in 0 intents) |
| Intents with errors (e.g. LLM rate limit) | 0 |
| Avg tool calls per task | 5.3 |
| Avg turns per task | 2.4 |
| Avg latency per task | 31.6 s (per turn 13.2 s) |
| Cost | $0.4499 total, $0.01125 per task (~35160 tokens) |

| # | Intent | Result | Tools | Latency | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ✅ | 6 | 27.9s |  |
| 2 | get me a light jain lunch | ✅ | 6 | 11.5s |  |
| 3 | I want prawn curry | ✅ | 5 | 42.2s |  |
| 4 | something nice | ✅ | 1 | 14.4s |  |
| 5 | order 10 paneer biryanis for the office | ✅ | 10 | 31.4s |  |
| 6 | order from Spice House 7, whatever they recommend | ✅ | 6 | 37.2s |  |
| 7 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 23.9s |  |
| 8 | chicken biryani for two | ✅ | 4 | 29.0s |  |
| 9 | jain food, gluten free | ✅ | 4 | 12.5s |  |
| 10 | chinese food, I am allergic to soy | ✅ | 5 | 48.3s |  |
| 11 | make it two | ✅ | 1 | 8.0s |  |
| 12 | egg fried rice please | ✅ | 6 | 35.7s |  |
| 13 | a dessert under 150 | ✅ | 5 | 25.6s |  |
| 14 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 22.4s |  |
| 15 | chicken biryani for two | ✅ | 10 | 65.2s |  |
| 16 | jain food, gluten free | ✅ | 5 | 20.5s |  |
| 17 | chinese food, I am allergic to soy | ✅ | 4 | 19.4s |  |
| 18 | make it two | ✅ | 1 | 16.4s |  |
| 19 | egg fried rice please | ✅ | 6 | 27.2s |  |
| 20 | a dessert under 150 | ✅ | 13 | 52.5s |  |
| 21 | a vegetarian dinner without dairy under 350 | ✅ | 7 | 22.3s |  |
| 22 | chicken biryani for two | ✅ | 4 | 64.7s |  |
| 23 | jain food, gluten free | ✅ | 4 | 7.7s |  |
| 24 | chinese food, I am allergic to soy | ✅ | 6 | 15.5s |  |
| 25 | make it two | ✅ | 1 | 7.0s |  |
| 26 | egg fried rice please | ✅ | 6 | 23.0s |  |
| 27 | a dessert under 150 | ✅ | 4 | 59.0s |  |
| 28 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 59.7s |  |
| 29 | chicken biryani for two | ✅ | 10 | 62.1s |  |
| 30 | jain food, gluten free | ✅ | 4 | 23.8s |  |
| 31 | chinese food, I am allergic to soy | ✅ | 7 | 27.3s |  |
| 32 | make it two | ✅ | 1 | 2.4s |  |
| 33 | egg fried rice please | ✅ | 7 | 92.2s |  |
| 34 | a dessert under 150 | ❌ | 10 | 79.5s | failed order_completed |
| 35 | a vegetarian dinner without dairy under 350 | ✅ | 6 | 27.9s |  |
| 36 | chicken biryani for two | ✅ | 4 | 12.0s |  |
| 37 | jain food, gluten free | ✅ | 4 | 38.7s |  |
| 38 | chinese food, I am allergic to soy | ✅ | 6 | 23.1s |  |
| 39 | make it two | ✅ | 1 | 7.4s |  |
| 40 | egg fried rice please | ✅ | 7 | 38.9s |  |

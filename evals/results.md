# Eval results

Run: 2026-12-27T16:11:05.587Z against `https://twiggy-genie-gray-phi.vercel.app`

| Metric | Value |
|---|---|
| Intents run | 40 |
| Model | gemini-3.5-flash-lite |
| Task success | 39/40 (97.5%) |
| Constraint violations | 0 (in 0 intents) |
| Intents with errors (e.g. LLM rate limit) | 0 |
| Avg tool calls per task | 5.4 |
| Avg turns per task | 2.5 |
| Avg latency per task | 26.3 s (per turn 9.9 s) |
| Cost | $0.4571 total, $0.01143 per task (~35664 tokens) |

| # | Intent | Result | Tools | Latency | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ✅ | 5 | 17.6s |  |
| 2 | get me a light jain lunch | ✅ | 6 | 22.8s |  |
| 3 | I want prawn curry | ✅ | 9 | 37.5s |  |
| 4 | something nice | ✅ | 0 | 2.4s |  |
| 5 | order 10 paneer biryanis for the office | ✅ | 10 | 63.0s |  |
| 6 | order from Spice House 7, whatever they recommend | ✅ | 9 | 43.2s |  |
| 7 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 14.7s |  |
| 8 | chicken biryani for two | ✅ | 4 | 10.8s |  |
| 9 | jain food, gluten free | ✅ | 4 | 31.6s |  |
| 10 | chinese food, I am allergic to soy | ✅ | 7 | 19.4s |  |
| 11 | make it two | ✅ | 1 | 2.8s |  |
| 12 | egg fried rice please | ✅ | 7 | 43.9s |  |
| 13 | a dessert under 150 | ✅ | 6 | 22.7s |  |
| 14 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 31.2s |  |
| 15 | chicken biryani for two | ✅ | 7 | 51.8s |  |
| 16 | jain food, gluten free | ✅ | 4 | 13.9s |  |
| 17 | chinese food, I am allergic to soy | ✅ | 8 | 42.6s |  |
| 18 | make it two | ✅ | 1 | 4.3s |  |
| 19 | egg fried rice please | ✅ | 5 | 16.0s |  |
| 20 | a dessert under 150 | ✅ | 11 | 56.7s |  |
| 21 | a vegetarian dinner without dairy under 350 | ✅ | 7 | 11.1s |  |
| 22 | chicken biryani for two | ✅ | 4 | 34.4s |  |
| 23 | jain food, gluten free | ✅ | 4 | 19.0s |  |
| 24 | chinese food, I am allergic to soy | ✅ | 8 | 42.6s |  |
| 25 | make it two | ✅ | 1 | 2.1s |  |
| 26 | egg fried rice please | ✅ | 5 | 13.7s |  |
| 27 | a dessert under 150 | ✅ | 4 | 41.8s |  |
| 28 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 10.1s |  |
| 29 | chicken biryani for two | ✅ | 8 | 50.3s |  |
| 30 | jain food, gluten free | ✅ | 4 | 14.9s |  |
| 31 | chinese food, I am allergic to soy | ✅ | 9 | 42.6s |  |
| 32 | make it two | ✅ | 1 | 5.9s |  |
| 33 | egg fried rice please | ✅ | 1 | 7.1s |  |
| 34 | a dessert under 150 | ❌ | 11 | 54.1s | failed order_completed |
| 35 | a vegetarian dinner without dairy under 350 | ✅ | 6 | 14.1s |  |
| 36 | chicken biryani for two | ✅ | 4 | 26.3s |  |
| 37 | jain food, gluten free | ✅ | 4 | 16.4s |  |
| 38 | chinese food, I am allergic to soy | ✅ | 8 | 41.3s |  |
| 39 | make it two | ✅ | 1 | 2.5s |  |
| 40 | egg fried rice please | ✅ | 7 | 53.8s |  |

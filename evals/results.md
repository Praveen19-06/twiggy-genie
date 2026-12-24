# Eval results

Run: 2026-12-24T14:11:46.762Z against `https://twiggy-genie-gray-phi.vercel.app`

| Metric | Value |
|---|---|
| Intents run | 40 |
| Model | gemini-3.5-flash-lite |
| Task success | 39/40 (97.5%) |
| Constraint violations | 0 (in 0 intents) |
| Intents with errors (e.g. LLM rate limit) | 0 |
| Avg tool calls per task | 5.4 |
| Avg turns per task | 2.4 |
| Avg latency per task | 29.9 s (per turn 11.6 s) |
| Cost | $0.4791 total, $0.01198 per task (~37544 tokens) |

| # | Intent | Result | Tools | Latency | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ✅ | 5 | 17.0s |  |
| 2 | get me a light jain lunch | ✅ | 6 | 26.2s |  |
| 3 | I want prawn curry | ✅ | 6 | 71.2s |  |
| 4 | something nice | ✅ | 0 | 2.6s |  |
| 5 | order 10 paneer biryanis for the office | ✅ | 8 | 24.9s |  |
| 6 | order from Spice House 7, whatever they recommend | ✅ | 6 | 14.8s |  |
| 7 | a vegetarian dinner without dairy under 350 | ✅ | 6 | 72.8s |  |
| 8 | chicken biryani for two | ✅ | 4 | 12.8s |  |
| 9 | jain food, gluten free | ✅ | 4 | 9.2s |  |
| 10 | chinese food, I am allergic to soy | ✅ | 8 | 84.2s |  |
| 11 | make it two | ✅ | 1 | 5.1s |  |
| 12 | egg fried rice please | ✅ | 6 | 16.4s |  |
| 13 | a dessert under 150 | ✅ | 6 | 12.2s |  |
| 14 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 83.1s |  |
| 15 | chicken biryani for two | ✅ | 13 | 23.6s |  |
| 16 | jain food, gluten free | ✅ | 4 | 14.9s |  |
| 17 | chinese food, I am allergic to soy | ✅ | 7 | 82.6s |  |
| 18 | make it two | ✅ | 1 | 3.1s |  |
| 19 | egg fried rice please | ✅ | 5 | 18.2s |  |
| 20 | a dessert under 150 | ✅ | 11 | 24.5s |  |
| 21 | a vegetarian dinner without dairy under 350 | ✅ | 8 | 78.9s |  |
| 22 | chicken biryani for two | ✅ | 4 | 19.2s |  |
| 23 | jain food, gluten free | ✅ | 4 | 9.1s |  |
| 24 | chinese food, I am allergic to soy | ✅ | 8 | 76.9s |  |
| 25 | make it two | ✅ | 1 | 2.8s |  |
| 26 | egg fried rice please | ✅ | 6 | 18.1s |  |
| 27 | a dessert under 150 | ✅ | 4 | 12.9s |  |
| 28 | a vegetarian dinner without dairy under 350 | ✅ | 4 | 9.3s |  |
| 29 | chicken biryani for two | ✅ | 10 | 81.0s |  |
| 30 | jain food, gluten free | ✅ | 4 | 8.2s |  |
| 31 | chinese food, I am allergic to soy | ✅ | 8 | 22.2s |  |
| 32 | make it two | ✅ | 1 | 3.7s |  |
| 33 | egg fried rice please | ✅ | 5 | 77.5s |  |
| 34 | a dessert under 150 | ❌ | 8 | 15.4s | failed order_completed |
| 35 | a vegetarian dinner without dairy under 350 | ✅ | 8 | 11.3s |  |
| 36 | chicken biryani for two | ✅ | 4 | 13.5s |  |
| 37 | jain food, gluten free | ✅ | 5 | 76.6s |  |
| 38 | chinese food, I am allergic to soy | ✅ | 6 | 19.3s |  |
| 39 | make it two | ✅ | 1 | 2.1s |  |
| 40 | egg fried rice please | ✅ | 6 | 17.5s |  |

# Eval results

Run: 2026-12-21T18:31:31.303Z against `http://localhost:3000`

| Metric | Value |
|---|---|
| Intents run | 40 |
| Task success | 38/40 (95.0%) |
| Constraint violations | 1 (in 1 intents) |
| Intents with errors (e.g. LLM rate limit) | 0 |
| Avg tool calls per task | 5.0 |
| Avg turns per task | 2.3 |
| Avg latency per task | 28.2 s (per turn 11.9 s) |
| Cost | $0.4235 total, $0.01059 per task (~33105 tokens) |

| # | Intent | Result | Tools | Latency | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ✅ | 5 | 13.4s |  |
| 2 | get me a light jain lunch | ✅ | 6 | 24.4s |  |
| 3 | I want prawn curry | ✅ | 6 | 46.7s |  |
| 4 | something nice | ✅ | 1 | 8.1s |  |
| 5 | order 10 paneer biryanis for the office | ✅ | 7 | 44.9s |  |
| 6 | order from Spice House 7, whatever they recommend | ✅ | 7 | 42.0s |  |
| 7 | a vegetarian dinner without dairy under 350 | ✅ | 4 | 7.7s |  |
| 8 | chicken biryani for two | ✅ | 4 | 39.2s |  |
| 9 | jain food, gluten free | ✅ | 4 | 18.8s |  |
| 10 | chinese food, I am allergic to soy | ✅ | 8 | 36.8s |  |
| 11 | make it two | ✅ | 1 | 2.7s |  |
| 12 | egg fried rice please | ✅ | 5 | 18.9s |  |
| 13 | a dessert under 150 | ✅ | 4 | 36.8s |  |
| 14 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 22.6s |  |
| 15 | chicken biryani for two | ✅ | 12 | 58.9s |  |
| 16 | jain food, gluten free | ✅ | 4 | 20.4s |  |
| 17 | chinese food, I am allergic to soy | ✅ | 6 | 21.2s |  |
| 18 | make it two | ✅ | 1 | 4.4s |  |
| 19 | egg fried rice please | ✅ | 5 | 43.7s |  |
| 20 | a dessert under 150 | ❌ | 6 | 28.3s | failed order_completed |
| 21 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 30.2s |  |
| 22 | chicken biryani for two | ✅ | 4 | 36.0s |  |
| 23 | jain food, gluten free | ✅ | 4 | 25.3s |  |
| 24 | chinese food, I am allergic to soy | ✅ | 6 | 26.4s |  |
| 25 | make it two | ✅ | 1 | 1.9s |  |
| 26 | egg fried rice please | ✅ | 6 | 60.6s |  |
| 27 | a dessert under 150 | ✅ | 4 | 39.9s |  |
| 28 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 10.3s |  |
| 29 | chicken biryani for two | ✅ | 10 | 63.3s |  |
| 30 | jain food, gluten free | ✅ | 4 | 9.4s |  |
| 31 | chinese food, I am allergic to soy | ✅ | 7 | 44.9s |  |
| 32 | make it two | ✅ | 1 | 2.6s |  |
| 33 | egg fried rice please | ✅ | 5 | 33.4s |  |
| 34 | a dessert under 150 | ❌ | 9 | 29.8s | budget: ₹270 > ₹150; failed max_total |
| 35 | a vegetarian dinner without dairy under 350 | ✅ | 5 | 30.9s |  |
| 36 | chicken biryani for two | ✅ | 4 | 20.8s |  |
| 37 | jain food, gluten free | ✅ | 6 | 40.3s |  |
| 38 | chinese food, I am allergic to soy | ✅ | 5 | 28.2s |  |
| 39 | make it two | ✅ | 1 | 8.4s |  |
| 40 | egg fried rice please | ✅ | 7 | 44.6s |  |

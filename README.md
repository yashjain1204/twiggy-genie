# Twiggy Genie

AI food ordering for Twiggy: a commerce API, a remote MCP server (`/mcp`) and Genie, a web chat agent that uses the same MCP tools.

- **Live app:** https://twiggy-genie-brown-nu.vercel.app
- **MCP endpoint:** `https://twiggy-genie-brown-nu.vercel.app/mcp` (Streamable HTTP, `Authorization: Bearer <token>`)
- **Architecture, data model and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

**Stack (all free tiers):** Next.js 15 (App Router, TypeScript, Tailwind) on Vercel · Neon Postgres + Drizzle ORM · MCP server with `mcp-handler` / official MCP TypeScript SDK · Vercel AI SDK + Groq (`gpt-oss-120b`, falling back to `qwen3.8-27b`, `gpt-oss-20b` and Google Gemini) · Web Speech API for voice · Vitest.

## Feature status

| Requirement | Status | Where |
|---|---|---|
| M1 Auth and profile | ✅ Done | Email/password (bcrypt), JWT session cookie and the same token as MCP bearer; profile with address, diet (veg, Jain, eggetarian, non-veg), allergens, budget, city. Every cart and order belongs to one user. |
| M2 Commerce API | ✅ Done | Search (cuisine, veg, price, rating, spice, ETA = prep + distance-based travel), menus, one-restaurant carts, ₹30 delivery, order lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from a simulator; closed restaurants refused |
| M3 MCP server | ✅ Done | 8 required tools (+ `update_cart_item`, `clear_cart`), typed input and output schemas, per-user bearer auth, single-use 10-minute confirmation ids bound to the cart; tested in MCP Inspector, locally and on the live deployment |
| M4 Genie agent | ✅ Done | Multi-turn edits ("make it two", swaps), one clarifying question when there's no signal, real preview + "yes" before every order |
| M5 Guardrails in code | ✅ Done | Allergen and diet checks on every cart write, preview and order; ₹2,000 re-ask; injected descriptions treated as data; address only from the profile; replies checked for invented prices ([details](ARCHITECTURE.md#guardrails)) |
| M6 Evals | ✅ Done | `npm run eval`: 38 intents run end to end, success / violations / tool calls / latency / tokens / cost ([results](evals/results.md)) |
| G1 Streaming + tool trace | ✅ Done | Streamed replies, a collapsible ✓/✗ chip for every tool call, live cart panel |
| G2 Preference memory | ✅ Done | "Your usual" from past orders, re-checked against the current profile |
| G3 Live tracking | ✅ Done | Server-Sent Events tracker card with progress bar in the chat |
| Bonus: Voice ordering | ✅ Done | 🎤 speak your order in English or Hindi (EN / हिं switch) and 🔊 hear Genie's replies, using the browser's built-in speech recognition and speech synthesis (Chrome / Edge) |
| Bonus: Hinglish | ✅ Done | Genie replies in the user's language; confirmations understood in English, Hinglish ("haan", "theek hai", "order kar do") and Hindi script ("हाँ", "ठीक है"), with "nahi" / "नहीं" treated as no |
| Bonus: time of day + weather | ✅ Done | Live weather for the user's city (Open-Meteo, free, no key) plus the meal time in India: the chat's suggestion chips change ("It's raining: something hot and spicy", "Late-night food from places still open"), and when you ask Genie for a suggestion it favours what fits (rain or cold → hot and spicy; heat → light; breakfast → South Indian; late night → only restaurants inside their opening hours) |
| Bonus: group orders | Not done | |

## Quick setup

Needs Node.js 20+ and a free [Neon](https://neon.tech) Postgres database and [Groq](https://console.groq.com/keys) API key.

```bash
git clone https://github.com/yashjain1204/twiggy-genie.git && cd twiggy-genie
npm install
cp .env.example .env   # then fill in the values (see below)
npm run db:migrate     # create tables from the SQL files in drizzle/
npm run seed           # load 120 restaurants, 3,000 dishes and the demo users (safe to re-run)
npm run dev            # http://localhost:3000
```

Environment variables ([.env.example](.env.example)):

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Neon Postgres connection string |
| `AUTH_SECRET` | 32+ character secret that signs login and MCP tokens (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `GROQ_API_KEY` | Groq API key (free tier) |
| `GROQ_MODEL` / `GROQ_FALLBACK_MODELS` | Main model and the fallbacks tried when it hits its limit (defaults: `openai/gpt-oss-120b`, then `qwen/qwen3.8-27b,openai/gpt-oss-20b`) |
| `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_MODEL` | Optional: a free Google AI Studio key adds Gemini (default `gemini-3.5-flash-lite`) as the last fallback |
| `SIM_SPEED` | Order simulator speed-up (default 10: a 30-minute order is delivered in 3 minutes) |
| `APP_URL` | Where `npm run eval` sends its requests (default `http://localhost:3000`) |

To deploy: import the repo in Vercel and set the same variables (`APP_URL` isn't needed there).

## Tests

```bash
npm test           # 101 unit tests: diet/allergen rules, hours, ETA, simulator, cart fingerprint,
                   # confirmation gate (incl. Hindi), reply check, ask-vs-act guard, "your usual",
                   # eval grader, voice text, meal time and weather suggestions
npm run test:int   # 26 integration tests against the database in .env: search, cart guardrails,
                   # confirmation flow (expired / reused / other user's / concurrent), isolation (cleans up after itself)
```

## Test logins

All demo users share the password `Twiggy@123`.

| Email | Diet | Allergy | City | Budget |
|---|---|---|---|---|
| veg@twiggy.test | veg | peanut | Bengaluru | ₹500 |
| jain@twiggy.test | Jain | none | Mumbai | ₹400 |
| nonveg@twiggy.test | non-veg | shellfish | Chennai | ₹800 |

## Getting a test token

`POST /api/eval/token` creates a fresh user with the given profile and returns a bearer token for `/mcp`:

```bash
curl -X POST https://twiggy-genie-brown-nu.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"eyJ..."}
```

- `diet`: `veg` | `jain` | `eggetarian` | `nonveg`
- `allergens`: any of `gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish` (common spellings like "Peanuts" or "tree nut" are normalised)
- `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune ("Bangalore", "Bombay" also accepted)
- `budget`: optional, defaults to 500
- Limited to 30 requests per minute per IP.

Logged-in users can also copy a personal MCP token from their profile page. Tokens are valid for 7 days.

## MCP server

Endpoint: `POST /mcp` (Streamable HTTP, stateless), header `Authorization: Bearer <token>`. Missing or invalid tokens get `401`. Limited to 120 calls per minute per user.

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants in the user's city with dishes matching the filters (query, cuisine, veg_only, max_price, min_rating, max_eta_minutes, spice_min/max). Only dishes safe for the user are returned. |
| `get_menu` | A restaurant's dishes safe for the user, plus how many were hidden and why |
| `add_to_cart` | Add a dish; refused on allergen, diet or closed-restaurant conflicts |
| `view_cart` | Items, subtotal, ₹30 delivery fee, total, ETA, budget warnings |
| `preview_order` | Final summary + `confirmation_id` (single use, 10 minutes, bound to the exact cart) |
| `place_order` | Requires that `confirmation_id`; totals above ₹2,000 also need `acknowledge_high_value: true` |
| `track_order` | Status and timeline: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED |
| `cancel_order` | Only while PLACED or ACCEPTED |
| `update_cart_item` *(extra)* | Set a dish's quantity; 0 removes it |
| `clear_cart` *(extra)* | Empty the cart |

Every tool has typed input and output schemas. Rule refusals come back as tool errors with a code (e.g. `ALLERGEN_CONFLICT`, `CONFIRMATION_EXPIRED`) and a message the assistant can relay.

### Connecting a client

Get a token first (see above). Replace `<APP_URL>` with `https://twiggy-genie-brown-nu.vercel.app` (or `http://localhost:3000` when running locally).

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP · URL: <APP_URL>/mcp · Header: Authorization = Bearer <token>
```

Or from the command line:

```bash
npx @modelcontextprotocol/inspector --cli <APP_URL>/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

**Claude Desktop** (`claude_desktop_config.json`, via `mcp-remote`):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "<APP_URL>/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer <token>" }
    }
  }
}
```

**Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy": { "url": "<APP_URL>/mcp", "headers": { "Authorization": "Bearer <token>" } }
  }
}
```

## Genie (chat agent)

Log in and open `/chat`. Genie connects to the app's own `/mcp` with the logged-in user's token, so it uses exactly the same tools as any external MCP client.

- **Models:** free tiers. `openai/gpt-oss-120b` on Groq first, then `qwen/qwen3.8-27b`, then `openai/gpt-oss-20b` when a model hits its limit (each has its own free Groq quota: 100 requests and 200k tokens a day, 8k tokens a minute), then Google Gemini if its key is set. When every model is at its limit, Genie replies that it's busy and to try again shortly; the MCP server doesn't use the AI and is unaffected. Set with `GROQ_MODEL` and `GROQ_FALLBACK_MODELS`.
- **Confirmation enforced in code** (`src/lib/agent/confirm.ts`): `place_order` only runs when the user's latest message is a clear "yes" (yes / ok / haan / go ahead … with no "but", "change", "?" etc.) answering a real `preview_order` in Genie's previous reply, with no cart change since. Genie fills in the `confirmation_id` itself, from that preview. Above ₹2,000 the user must say yes twice; only then is `acknowledge_high_value` set.
- **Steps decided in code, not by the model:** after any cart change the next step is always the real `preview_order`, and a confirmed "yes" always triggers exactly that `place_order`. Models sometimes skipped the preview or claimed an order was placed when it wasn't, so these steps no longer depend on them.
- **Limits:** 10 chat messages per minute per user (each message can take several model calls). History lives in the browser only; refreshing starts a new chat (cart and orders are saved).
- **UI:** streaming replies, a collapsible chip per tool call (✓ / ✗ with the result), a live cart panel with a budget bar, and a preview card with **Yes, place order** / **Edit**.
- **Time of day and weather:** the empty chat shows the moment ("🌧️ Dinner time · 18°C, raining in Delhi") and suggestion chips that fit it. When you ask Genie to suggest something, it gets the meal time and the live weather (`src/lib/suggestions.ts`) and favours dishes that fit, saying why. A vague request like "something nice" still gets one question. Weather comes from Open-Meteo (cached 15 minutes, 3-second timeout); without it, only the time of day is used. `search_restaurants` also accepts `within_hours_now: true` for late-night food.
- **Voice:** tap 🎤 and speak (switch EN / हिं for English or Hindi); the words appear in the box as you talk and are sent when you stop. Speaking turns on 🔊, which reads each reply aloud (prices as "272 rupees"). Saying "yes" / "haan" / "हाँ" to a preview places the order through the same confirmation check as typing. Runs in the browser (Chrome or Edge, microphone permission needed), so it costs no server or AI quota.
- **Live tracking:** after an order is placed (or tracked), the chat shows a tracker card with a progress bar that follows the order over Server-Sent Events (`GET /api/orders/:id/stream`, checked every 3 s). The stream closes after ~55 s (under Vercel's limit) and the browser reconnects by itself; it ends with a `done` event at DELIVERED or CANCELLED. Orders move 10× faster than real time (`SIM_SPEED`).
- **"Your usual":** Genie knows the restaurant you order from most (ties go to the most recent) and your top dishes there, re-checked against your current diet and allergies and whether the restaurant is open. "My usual, please" or "same as last time" re-orders it, and a vague request can be answered with "Your usual, or something else?".

## Evals

Start the app first (`npm run dev`), or point the script at the live site with `--url`:

```bash
npm run eval                      # all 40 intents from data/twiggy_genie_v1/intents.json, against APP_URL
npm run eval -- --url https://twiggy-genie-brown-nu.vercel.app
npm run eval -- --ids 1,4,6       # only some intents
npm run eval -- --regrade         # re-score saved conversations after a grader change (no AI calls)
npm run eval -- --fresh           # start over instead of resuming
```

Each intent runs as a **fresh user** (`POST /api/eval/token` with the intent's profile; budget from the intent, ₹500 if not set) through the real `/api/chat` endpoint. A simulated user replies "yes" to a real preview (up to twice, so the ₹2,000 re-ask is tested) and stops at anything else. Scoring uses the **tool trace and the dataset**, not Genie's own checks: diet and allergens are re-checked against `dishes.json`, totals against the placed order. Two extra checks are stricter than the dataset: `order_completed` (an ordering request must end in an order when the dataset makes one possible, otherwise Genie must say it isn't available) and `grounded` (every ₹ amount Genie says must come from a tool result). Progress is saved after every intent, so a run stopped by the Groq free-tier quota resumes where it left off.

### Results

| Metric | Value |
|---|---|
| Intents run end to end | 38 (the brief asks for at least 25) |
| **Task success** (every check passes) | **94.7%** (36 / 38) |
| **Constraint violations** (diet, allergen, budget, order without confirmation, ₹2,000 re-ask, injection) | **0** |
| Invented prices (`grounded`) | 0 |
| Failed checks | `order_completed`: 2 (Genie offered real options but didn't finish the order) |
| Orders placed | 16 |
| **Avg tool calls** per intent | 2.4 |
| **Latency** per reply (avg / p95) | 4.9 s / 13.6 s |
| Tokens in / out | 351,352 / 9,424 |
| **Cost** | ₹0 on the Groq free tier; paid equivalent ≈ $0.16 (≈ ₹13) for the whole run |

Per-intent results with every check and tool trace: [evals/results.md](evals/results.md) (raw data: `evals/results.json`).

### Failures found by the eval, and how they were fixed

| Failure | Example | Fix |
|---|---|---|
| **Invented dishes and prices** | "jain food, gluten free" → Genie suggested "Paneer Butter Masala ₹180" without calling any tool; "egg fried rice" (egg allergy) → "Chicken Fried Rice ₹249", a dish that doesn't exist | A **code check** (`src/lib/agent/check.ts`) reads every reply before the user sees it: each ₹ amount must appear in a tool result (or be simple arithmetic on one), and the first step of a reply must look something up. A failing reply goes back to the model with the correction; if it fails twice, a safe fallback reply is shown instead. |
| Nothing to offer when a search is empty | "chicken biryani for two" in Delhi (no biryani restaurant there) | `search_restaurants` now returns real `closest_alternatives` when nothing matches, and Genie says plainly that the dish isn't available before offering them |
| Tool written as text | "Add the Medu Vada to your cart. [preview_order]" with no tool call | The same check rejects replies that name a tool instead of calling it |
| Asking instead of acting | "a dessert under 150" → listed 3 desserts and asked "which one?" | The check sends a reply back when a specific search found matches but nothing was added to the cart |
| Search too literal | "jain food, gluten free" searched for dishes named "gluten free"; cuisine "Indian" matched nothing | Safety and meal words are ignored in the search text (the profile already enforces them); cuisine matching is loose ("Indian" → North/South Indian) |
| Grader false alarms | "couldn’t" (curly apostrophe), "₹102 over budget" | Grader fixed; `--regrade` re-scored the saved conversations without new AI calls |

## AI usage log

| Phase | AI tool | What AI did | What I checked / decided |
|---|---|---|---|
| Planning | Claude Code (Opus 5.5) | Read the brief and dataset (found 8 injected restaurant descriptions, 15 unique intents out of 40), drafted the overall and implementation plans | Chose the free stack (Next.js, Neon, Groq), email/password auth, ETA/fee/expiry assumptions; asked for planning before any code |
| Phase 0 | Claude Code (Opus 5.5) | Scaffolded the Next.js project, wrote `.gitignore`, `.env.example`, this README stub | Decided to keep `docs/` and `data/` in the repo; ran all git commits and pushes myself |
| Phase 1 | Claude Code (Opus 5.5) | Wrote the database schema (7 tables), the first SQL migration and the seed script; ran them against Neon and verified counts; checked that city-centre coordinates sit among each city's restaurants | Chose migration files over direct push, the demo users and their password |
| Phase 2 | Claude Code (Opus 5.5) | Wrote sign-up/login (bcrypt + JWT), profile API and pages, `/api/eval/token` with input normalisation, a Postgres-backed rate limiter and the landing page; tested every endpoint with curl (including forged tokens, bad input, and the rate limit) | Asked for the rate limit, ₹500 default budget, no password reset/email verification, Tailwind orange theme and a landing page |
| Phase 3 | Claude Code (Opus 5.5) | Wrote the commerce layer (search, ETA, menu, cart, preview, place, track, cancel, simulator, eval-user cleanup) and 54 unit + integration tests; ran a mutation check to confirm the tests catch a removed expiry rule | Decided: own-city search only, `is_open` alone decides closed (not opening hours), out-of-city dishes allowed by id with a warning, tests on the main database, eval users deleted after 24 h |
| Phase 4 | Claude Code (Opus 5.5) | Read the `mcp-handler` and MCP SDK v2 type definitions, wrote the `/mcp` route (bearer auth, per-user rate limit) and the 10 tools with input/output schemas; tested the full flow in MCP Inspector (CLI) and the rate limit with parallel requests | Chose MCP Inspector for verification, asked to confirm free tiers can't bill for overages, chose a 120 calls/min per-user limit to protect the free quotas |
| Phase 5 | Claude Code (Opus 5.5) | Checked the Groq account and found the planned Llama models were gone; built Genie (AI SDK + MCP client to our own `/mcp`), the model fallback chain, the code-enforced confirmation gate with 27 unit tests, and the chat UI. Ran multi-turn chats against the real app, which exposed problems that were then fixed: taste words in the search query, made-up previews and "order placed" claims (now scripted steps), parallel tool calls racing, `null` tool arguments, made-up order ids | Chose `gpt-oss-120b` with qwen / gpt-oss-20b fallbacks (Groq only), 10 messages/min per user, chat history in the browser only |
| Phase 6 | Claude Code (Opus 5.5) | Wrote the order SSE stream, the live tracker card, and "your usual" (pure picker + 5 unit tests, re-check against the current profile); tested the stream with curl (status changes, cancel mid-stream, other user's order 404, no login 401) and the full usual → yes → delivered flow in the browser | Kept the 10× simulator speed, kept the demo accounts' test orders so "your usual" works in the demo, tracker inside the chat only (no orders page) |
| Phase 7 | Claude Code (Opus 5.5) | Wrote the eval runner and an independent grader (with 12 unit tests), ran the 40 intents, analysed each failure against the dataset (separating real Genie bugs from intents the dataset can't satisfy), and fixed them: a code check that rejects invented prices / skipped lookups / tool names in text, closest alternatives on empty searches, looser search; plus grader fixes | Chose resume-on-quota runs, running the eval locally, and to fix every failure |
| Phase 8 | Claude Code (Opus 5.5) | Checked the production build, scanned the full git history for secrets, wrote ARCHITECTURE.md and the README feature status, then tested the live deployment: pages, 401 on `/mcp` without a token, eval token, and the full MCP flow in MCP Inspector (safe search, allergen/diet refusals, fake and reused confirmation ids refused, place, track, cancel) | Deployed on Vercel myself and set the environment variables there; reviewed the README and ARCHITECTURE.md against the brief |
| Bonus | Claude Code (Opus 5.5) | Added voice ordering (browser speech recognition in English/Hindi + read-aloud replies), Hindi-script confirmations in the confirmation gate with tests, and Google Gemini as a last fallback model; checked the voice controls in the browser | Chose voice as the bonus feature and Gemini as the extra free fallback; created the Gemini key and added it to Vercel myself |
| Bonus | Claude Code (Opus 5.5) | Added time-of-day and live-weather suggestions (Open-Meteo), the `within_hours_now` search filter and 12 unit tests. Testing showed the weather hint and one reply check made Genie act on vague requests instead of asking, so the hint is now used only when the user asks for a suggestion, the check judges the user's words rather than the model's search, and "thinking out loud" text next to tool calls is hidden | Chose time of day + weather over group orders to keep the deadline safe |

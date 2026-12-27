# Twiggy Genie

AI food ordering for Twiggy: a commerce API, a remote MCP server (`/mcp`) and Genie, a web chat agent that uses the same MCP tools.

> Work in progress. Setup, test logins, feature status, eval results and the AI usage log will be filled in as each phase lands.

## Quick setup

```bash
npm install
cp .env.example .env   # then fill in the values
npm run db:migrate     # create tables from the SQL files in drizzle/
npm run seed           # load 120 restaurants, 3,000 dishes and the demo users (safe to re-run)
npm run dev
```

## Tests

```bash
npm test           # unit tests: diet rules, allergens, opening hours, ETA, simulator, cart fingerprint
npm run test:int   # integration tests against the database in .env (cleans up after itself)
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
curl -X POST http://localhost:3000/api/eval/token \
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

Get a token first (see above). Replace `<APP_URL>` with `http://localhost:3000` or the live URL.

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

- **Models:** Groq free tier. `openai/gpt-oss-120b` first, then `qwen/qwen3.8-27b`, then `openai/gpt-oss-20b` when a model hits its limit (each has its own quota: 100 requests/day, 8k tokens/min). Set with `GROQ_MODEL` and `GROQ_FALLBACK_MODELS`.
- **Confirmation enforced in code** (`src/lib/agent/confirm.ts`): `place_order` only runs when the user's latest message is a clear "yes" (yes / ok / haan / go ahead … with no "but", "change", "?" etc.) answering a real `preview_order` in Genie's previous reply, with no cart change since. Genie fills in the `confirmation_id` itself, from that preview. Above ₹2,000 the user must say yes twice; only then is `acknowledge_high_value` set.
- **Steps decided in code, not by the model:** after any cart change the next step is always the real `preview_order`, and a confirmed "yes" always triggers exactly that `place_order`. Models sometimes skipped the preview or claimed an order was placed when it wasn't, so these steps no longer depend on them.
- **Limits:** 10 chat messages per minute per user (each message can take several model calls). History lives in the browser only; refreshing starts a new chat (cart and orders are saved).
- **UI:** streaming replies, a collapsible chip per tool call (✓ / ✗ with the result), a live cart panel with a budget bar, and a preview card with **Yes, place order** / **Edit**.
- **Live tracking:** after an order is placed (or tracked), the chat shows a tracker card with a progress bar that follows the order over Server-Sent Events (`GET /api/orders/:id/stream`, checked every 3 s). The stream closes after ~55 s (under Vercel's limit) and the browser reconnects by itself; it ends with a `done` event at DELIVERED or CANCELLED. Orders move 10× faster than real time (`SIM_SPEED`).
- **"Your usual":** Genie knows the restaurant you order from most (ties go to the most recent) and your top dishes there, re-checked against your current diet and allergies and whether the restaurant is open. "My usual, please" or "same as last time" re-orders it, and a vague request can be answered with "Your usual, or something else?".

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

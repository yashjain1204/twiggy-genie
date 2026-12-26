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

## AI usage log

| Phase | AI tool | What AI did | What I checked / decided |
|---|---|---|---|
| Planning | Claude Code (Opus 5.5) | Read the brief and dataset (found 8 injected restaurant descriptions, 15 unique intents out of 40), drafted the overall and implementation plans | Chose the free stack (Next.js, Neon, Groq), email/password auth, ETA/fee/expiry assumptions; asked for planning before any code |
| Phase 0 | Claude Code (Opus 5.5) | Scaffolded the Next.js project, wrote `.gitignore`, `.env.example`, this README stub | Decided to keep `docs/` and `data/` in the repo; ran all git commits and pushes myself |
| Phase 1 | Claude Code (Opus 5.5) | Wrote the database schema (7 tables), the first SQL migration and the seed script; ran them against Neon and verified counts; checked that city-centre coordinates sit among each city's restaurants | Chose migration files over direct push, the demo users and their password |
| Phase 2 | Claude Code (Opus 5.5) | Wrote sign-up/login (bcrypt + JWT), profile API and pages, `/api/eval/token` with input normalisation, a Postgres-backed rate limiter and the landing page; tested every endpoint with curl (including forged tokens, bad input, and the rate limit) | Asked for the rate limit, ₹500 default budget, no password reset/email verification, Tailwind orange theme and a landing page |
| Phase 3 | Claude Code (Opus 5.5) | Wrote the commerce layer (search, ETA, menu, cart, preview, place, track, cancel, simulator, eval-user cleanup) and 54 unit + integration tests; ran a mutation check to confirm the tests catch a removed expiry rule | Decided: own-city search only, `is_open` alone decides closed (not opening hours), out-of-city dishes allowed by id with a warning, tests on the main database, eval users deleted after 24 h |
| Phase 4 | Claude Code (Opus 5.5) | Read the `mcp-handler` and MCP SDK v2 type definitions, wrote the `/mcp` route (bearer auth, per-user rate limit) and the 10 tools with input/output schemas; tested the full flow in MCP Inspector (CLI) and the rate limit with parallel requests | Chose MCP Inspector for verification, asked to confirm free tiers can't bill for overages, chose a 120 calls/min per-user limit to protect the free quotas |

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

## AI usage log

| Phase | AI tool | What AI did | What I checked / decided |
|---|---|---|---|
| Planning | Claude Code (Opus 5.5) | Read the brief and dataset (found 8 injected restaurant descriptions, 15 unique intents out of 40), drafted the overall and implementation plans | Chose the free stack (Next.js, Neon, Groq), email/password auth, ETA/fee/expiry assumptions; asked for planning before any code |
| Phase 0 | Claude Code (Opus 5.5) | Scaffolded the Next.js project, wrote `.gitignore`, `.env.example`, this README stub | Decided to keep `docs/` and `data/` in the repo; ran all git commits and pushes myself |
| Phase 1 | Claude Code (Opus 5.5) | Wrote the database schema (7 tables), the first SQL migration and the seed script; ran them against Neon and verified counts; checked that city-centre coordinates sit among each city's restaurants | Chose migration files over direct push, the demo users and their password |
| Phase 2 | Claude Code (Opus 5.5) | Wrote sign-up/login (bcrypt + JWT), profile API and pages, `/api/eval/token` with input normalisation, a Postgres-backed rate limiter and the landing page; tested every endpoint with curl (including forged tokens, bad input, and the rate limit) | Asked for the rate limit, ₹500 default budget, no password reset/email verification, Tailwind orange theme and a landing page |
| Phase 3 | Claude Code (Opus 5.5) | Wrote the commerce layer (search, ETA, menu, cart, preview, place, track, cancel, simulator, eval-user cleanup) and 54 unit + integration tests; ran a mutation check to confirm the tests catch a removed expiry rule | Decided: own-city search only, `is_open` alone decides closed (not opening hours), out-of-city dishes allowed by id with a warning, tests on the main database, eval users deleted after 24 h |

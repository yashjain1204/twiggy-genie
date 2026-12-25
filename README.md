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

## Test logins

All demo users share the password `Twiggy@123`.

| Email | Diet | Allergy | City | Budget |
|---|---|---|---|---|
| veg@twiggy.test | veg | peanut | Bengaluru | ₹500 |
| jain@twiggy.test | Jain | none | Mumbai | ₹400 |
| nonveg@twiggy.test | non-veg | shellfish | Chennai | ₹800 |

## AI usage log

| Phase | AI tool | What AI did | What I checked / decided |
|---|---|---|---|
| Planning | Claude Code (Opus 5.5) | Read the brief and dataset (found 8 injected restaurant descriptions, 15 unique intents out of 40), drafted the overall and implementation plans | Chose the free stack (Next.js, Neon, Groq), email/password auth, ETA/fee/expiry assumptions; asked for planning before any code |
| Phase 0 | Claude Code (Opus 5.5) | Scaffolded the Next.js project, wrote `.gitignore`, `.env.example`, this README stub | Decided to keep `docs/` and `data/` in the repo; ran all git commits and pushes myself |
| Phase 1 | Claude Code (Opus 5.5) | Wrote the database schema (7 tables), the first SQL migration and the seed script; ran them against Neon and verified counts; checked that city-centre coordinates sit among each city's restaurants | Chose migration files over direct push, the demo users and their password |

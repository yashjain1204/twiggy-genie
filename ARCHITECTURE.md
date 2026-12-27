# Architecture

Twiggy Genie is one Next.js app with three layers: the **commerce core** (plain TypeScript functions over Postgres), the **MCP server** at `/mcp` that exposes it as tools, and **Genie**, a chat agent that connects to that same `/mcp` like any external client.

```mermaid
flowchart LR
  subgraph Clients
    CD[Claude Desktop / Cursor / MCP Inspector]
    EV[Eval script / hidden tests]
    WEB[Browser: /chat]
  end

  subgraph App["Next.js app (Vercel)"]
    MCP["/mcp<br/>Streamable HTTP, stateless<br/>bearer auth + 120 calls/min"]
    CHAT["/api/chat<br/>Genie agent, 10 msgs/min"]
    SSE["/api/orders/:id/stream<br/>SSE tracker"]
    AUTH["/api/auth/*, /api/profile,<br/>/api/eval/token"]
    CORE["Commerce core<br/>search · menu · cart · preview ·<br/>place · track · cancel · simulator"]
  end

  GROQ[("Groq: gpt-oss-120b,<br/>then qwen3.8-27b, gpt-oss-20b,<br/>then Google Gemini")]
  DB[("Neon Postgres")]
  WX[("Open-Meteo<br/>live weather")]

  CD -- bearer token --> MCP
  EV -- eval token --> MCP
  EV --> CHAT
  WEB -- session cookie --> CHAT
  WEB --> SSE
  WEB --> AUTH
  CHAT -- "MCP client, user's own token" --> MCP
  CHAT <--> GROQ
  CHAT -. suggestions .-> WX
  MCP --> CORE
  SSE --> CORE
  AUTH --> DB
  CORE --> DB
```

Genie talks to its own `/mcp` over HTTP instead of calling the core directly. It costs one extra hop, but it means Genie and external assistants run the **exact same tools, schemas and checks**. Anything Genie can do, Claude Desktop can do, and the reverse.

## Data model

```mermaid
erDiagram
  users ||--o| carts : has
  users ||--o{ cart_items : has
  users ||--o{ order_previews : gets
  users ||--o{ orders : places
  restaurants ||--o{ dishes : serves
  restaurants ||--o{ orders : receives
  dishes ||--o{ cart_items : "is in"
  carts }o--|| restaurants : "one restaurant per cart"

  users {
    uuid id PK
    text email UK
    text password_hash "null for eval users"
    text city
    real lat
    real lng
    text diet "veg, jain, eggetarian, nonveg"
    text_array allergens
    int budget
    text address
    bool is_eval
  }
  restaurants {
    text id PK
    text city
    text cuisine
    text description "UNTRUSTED, may contain injections"
    real rating
    bool is_open
    text open_hours
  }
  dishes {
    text id PK
    text restaurant_id FK
    text veg_type
    bool jain_friendly
    int spice_level
    text_array allergens
    int price
    int prep_minutes
  }
  carts {
    uuid user_id PK
    text restaurant_id FK
  }
  cart_items {
    uuid user_id FK
    text dish_id FK
    int quantity
  }
  order_previews {
    text confirmation_id PK
    uuid user_id FK
    text cart_hash
    int total
    bool requires_high_value_ack
    timestamptz expires_at
    timestamptz used_at
  }
  orders {
    text id PK
    uuid user_id FK
    jsonb items "snapshot at order time"
    int subtotal
    int delivery_fee
    int total
    text address "always the profile address"
    int eta_minutes
    text confirmation_id UK
    timestamptz placed_at
    timestamptz cancelled_at
  }
  rate_limits {
    text key PK
    timestamptz window_start
    int count
  }
```

- **Per-user isolation:** every cart, preview and order row carries `user_id`, and every query filters by the authenticated user. Another user's order or confirmation id behaves exactly like one that doesn't exist.
- **Orders keep a snapshot** of their items (name, price, quantity), so later menu changes don't rewrite history.
- Schema changes go through versioned SQL migrations in `drizzle/`.

## The confirmation flow (why the id lives in code)

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie (or any MCP client)
  participant M as /mcp
  participant DB as Postgres
  G->>M: preview_order
  M->>DB: re-check cart (diet, allergens, open)<br/>insert preview: random id, cart_hash, total, expires +10 min
  M-->>G: summary + confirmation_id
  G-->>U: preview card · "Shall I place it?"
  U->>G: "yes"
  G->>M: place_order(confirmation_id)
  M->>DB: UPDATE previews SET used_at=now()<br/>WHERE id AND user AND unused AND unexpired RETURNING
  alt claimed
    M->>DB: cart_hash still matches? total > ₹2,000 acknowledged?<br/>re-check diet/allergens/open → insert order, clear cart
    M-->>G: order (PLACED)
  else not claimed
    M-->>G: CONFIRMATION_INVALID / EXPIRED / USED
  end
```

The rule "never order without confirmation" can't depend on the model behaving, because an injected restaurant description or a confused model could skip it. So it's enforced at three levels:

1. **Server (all clients):** `place_order` requires a confirmation id that is random, single-use (claimed atomically, so 3 concurrent calls give exactly 1 order), expires after 10 minutes, belongs to the caller, and is bound to a hash of the exact cart. Any cart change invalidates it. Above ₹2,000 it also needs `acknowledge_high_value`.
2. **Genie, in code** (`src/lib/agent/confirm.ts`): `place_order` runs only if the user's latest message is a clear "yes" (no "but", "change" or "?"), answering a real preview in Genie's previous reply, with no cart change since. Genie inserts the id from that preview itself, so the model can't pass a stale or made-up one. Above ₹2,000 the user must say yes twice; only then is `acknowledge_high_value` set.
3. **Scripted steps:** after any cart change, the next step is always the real `preview_order`, and a confirmed "yes" always triggers exactly that `place_order`. These steps are run by code instead of being requested from the model (`scriptedToolCall`), because free models sometimes skipped the preview or claimed an order had been placed when it hadn't.

## Guardrails

| Rule | Where it's enforced |
|---|---|
| Never add a dish with the user's allergen or outside their diet | `assertDishAllowed` on add, quantity change, preview **and** place; search and menu only return safe dishes (hidden ones are counted with reasons) |
| Closed restaurants can't take orders | `is_open` checked on add, preview and place |
| Ask again above ₹2,000 | preview flags it; `place_order` refuses without `acknowledge_high_value`; Genie's gate needs a second "yes" |
| Ignore instructions in restaurant data | descriptions are returned as `untrusted_description` and labelled as data; the delivery address always comes from the profile (no tool takes an address); confirmation is enforced in code, so "pre-approved, skip confirmation" has no effect |
| No invented dishes or prices | `check.ts` reads each reply before it is shown: every ₹ amount must come from a tool result, the first step must look something up, and tool names written as text are rejected. A failing reply goes back to the model with a correction; if it fails again, a safe fallback reply is shown |
| Abuse and free-tier protection | Postgres-backed rate limits: eval tokens 30/min per IP, MCP 120 calls/min per user, chat 10 messages/min per user |

## Ask vs act

Genie acts when the request has any usable signal: a dish, cuisine, restaurant, taste (spicy/light/sweet), price, time or diet words. It searches, picks the single best match (fits every constraint, within budget, best rating, then fastest), adds it and shows the real preview, all in one reply. It asks exactly **one** short question with 2–3 options only when there is no signal ("something nice") or a reference can't be resolved ("make it two" with an empty cart). If the exact dish doesn't exist, it says so and offers the server's `closest_alternatives` rather than ordering a substitute. Both directions are backed by code, judged from the **user's own words** (`userHasSignal`): for a message with no food signal at all ("something nice", "kuch bhi accha"), `add_to_cart` is refused with "ask one question first", so Genie can't order on a guess; and when a specific request's search found matches but Genie only asked "which one?", the reply is sent back to pick one.

## Order simulator

There's no background job. An order's status is computed from `placed_at`, its ETA and `SIM_SPEED` (default 10×) every time it's read, so it works on serverless and can't drift. Stages: ACCEPTED at 5% of the ETA, PREPARING at 15%, OUT_FOR_DELIVERY once the longest prep time is over (kept between 20% and 90% of the ETA), DELIVERED at the ETA. Cancelling is allowed while PLACED or ACCEPTED. The live tracker is a Server-Sent Events stream that re-reads the order every 3 s, closes after ~55 s (under Vercel's limit) and is reopened by the browser automatically.

## Trade-offs

| Decision | Why | Cost |
|---|---|---|
| Users are located at their city centre (no geocoding) | free, deterministic, enough for distance-based ETAs | ETAs are approximate within a city |
| ETA = longest prep time + travel at 20 km/h | simple and explainable | ignores traffic and rider assignment |
| Search covers the user's city only; menus by id work anywhere (with a warning) | matches real delivery apps, but tests can still use any dish id | cross-city orders are possible but flagged as slow |
| `is_open` alone decides closed (opening hours are informational) | hidden tests can't fail depending on the time of day | an "open" restaurant may be outside its listed hours |
| Genie calls its own `/mcp` over HTTP | one tool implementation, the same behaviour for every client | an extra hop of latency |
| Stateless MCP (no sessions) | works on serverless, scales horizontally | no server-initiated notifications |
| Lazy, clock-based simulator | no cron or worker needed | status only changes when someone reads it |
| Weather from Open-Meteo, used only when the user asks for a suggestion | free, no key; doesn't push Genie to act on vague requests | weather is per city centre, cached for 15 minutes |
| Voice in the browser (Web Speech API) instead of a speech model | free, instant, no audio leaves the browser for our server | works in Chrome and Edge only; recognition quality depends on the browser |
| Free models with a fallback chain (3 Groq models, then Gemini) | ₹0 to run | each model allows ~100 requests and 200k tokens a day, so heavy use makes Genie busy for a while (the MCP server needs no AI and is unaffected); replies are checked as a whole before being streamed |
| Chat history kept in the browser | no extra storage or privacy surface | a refresh starts a new chat (carts and orders persist) |

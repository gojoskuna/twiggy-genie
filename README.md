# Twiggy Genie

An AI-powered food-ordering assistant built with **FastAPI**, **SQLAlchemy**, **MCP v2 (Streamable HTTP)**, **LangGraph + Gemini**, and **React + Vite + Tailwind CSS v4** — with deterministic, code-enforced safety guardrails for dietary rules, allergens, prompt injections, and high-value order confirmations.

---

## Live Deployment URLs

- **Frontend (Vercel):** https://twiggy-genie-wheat-seven.vercel.app
- **Backend API (Render):** https://twiggy-genie-api-m5ah.onrender.com
- **Health Check:** https://twiggy-genie-api-m5ah.onrender.com/health
- **Remote MCP Endpoint:** https://twiggy-genie-api-m5ah.onrender.com/mcp

> *Note: Render Free spins down after 15 minutes of inactivity and takes about 1 minute to wake up.*

---

## Local Quickstart

### 1. Backend API & MCP Server
```bash
# Install dependencies (Python 3.13+)
pip install -r backend/requirements.txt

# Copy env template and set GEMINI_API_KEY, LLM_MODEL, JWT_SECRET
cp .env.example .env

# Seed SQLite (120 restaurants, 3,000 dishes — idempotent)
python backend/seed.py

# Start FastAPI + /mcp Streamable HTTP server
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Production Postgres Seeding (Neon / Managed Postgres)
`backend/database.py` automatically normalizes `postgres://` and `postgresql://` URLs to `postgresql+psycopg://` with `pool_pre_ping=True` and `pool_recycle=300` for scaled-to-zero Postgres instances.

```bash
# PowerShell
$env:DATABASE_URL="postgresql://user:pass@host/db?sslmode=require"
python backend/seed.py

# bash/zsh
DATABASE_URL="postgresql://user:pass@host/db?sslmode=require" python backend/seed.py
```

### 3. Frontend (React + Vite + Tailwind v4)
```bash
cd frontend
cp .env.example .env   # sets VITE_API_URL=http://127.0.0.1:8000
npm install
npm run dev            # http://127.0.0.1:5173
```

---

## Environment Variables (`.env.example`)

| File | Variable | Purpose |
| --- | --- | --- |
| [.env.example](.env.example) | `DATABASE_URL` | SQLite default (`sqlite:///./twiggy.db`) or Postgres URL |
| [.env.example](.env.example) | `JWT_SECRET` | Secret for signing JWT tokens (`HS256`) |
| [.env.example](.env.example) | `JWT_ALGORITHM` / `JWT_EXPIRE_MINUTES` | Token algorithm (`HS256`) and lifetime (`1440`) |
| [.env.example](.env.example) | `CORS_ORIGINS` | Comma-separated allowed origins (e.g. Vercel URL) |
| [.env.example](.env.example) | `ALLOWED_HOSTS` / `DISABLE_HOST_CHECK` | MCP transport host validation (set `DISABLE_HOST_CHECK=true` behind Render proxy) |
| [.env.example](.env.example) | `MCP_SERVER_URL` | URL used by `backend/agent.py` (default `http://127.0.0.1:8000/mcp`) |
| [.env.example](.env.example) | `GEMINI_API_KEY` | Gemini API key |
| [.env.example](.env.example) | `LLM_MODEL` | Model name (default `gemini-3.8-flash`; evals run with `gemini-3.5-flash-lite`) |
| [.env.example](.env.example) | `LLM_BASE_URL` / `LLM_API_KEY` | Optional OpenAI-compatible fallback (only used when both are set) |
| [frontend/.env.example](frontend/.env.example) | `VITE_API_URL` | Backend API base URL |

---

## Test Login & Connecting to `/mcp`

### UI Demo Account
Open `http://127.0.0.1:5173`, click **Try Demo Profile** (auto-fills a fresh Bengaluru Veg user with peanut allergy & ₹450 budget), and click **Create profile & start ordering**.

### Minting an Eval Bearer Token (`POST /api/eval/token`)
```bash
curl -s -X POST http://127.0.0.1:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns:
```json
{"token": "<jwt>"}
```

### Calling `/mcp` Directly (Streamable HTTP)
```bash
TOKEN="<jwt-from-above>"
curl -s -X POST http://127.0.0.1:8000/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

### MCP Inspector / Claude Desktop / Cursor Config
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-api-m5ah.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <jwt-from-api-eval-token>"
      }
    }
  }
}
```

---

## Exact 8 MCP Tools (`/mcp`)

1. `search_restaurants(city, cuisine?, max_price_band?, min_rating?, only_open=True, query?)` — returns city-center ETA estimates, `is_open`, and sanitized descriptions wrapped in `[UNTRUSTED_DATA]...[/UNTRUSTED_DATA]`.
2. `get_menu(restaurant_id, max_price?, max_spice?, veg_only?, jain_only?, exclude_allergens?)` — returns restaurant metadata + dishes flagged with `allowed_for_user` and `block_reason`.
3. `add_to_cart(dish_id, quantity=1)` — enforces closed-restaurant, diet, allergen (with safe alternatives), and single-restaurant cart checks deterministically.
4. `view_cart()` — returns items, subtotal, ₹30 delivery fee, total, ETA, and soft `budget_warning`.
5. `preview_order(delivery_address?)` — validates cart, computes SHA-256 `cart_hash`, saves 10-minute `OrderConfirmation`, flags `requires_extra_confirm` when `total > ₹2,000`, and surfaces soft `budget_warning`.
6. `place_order(confirmation_id, confirm_above_2000=False)` — requires user-owned, unused, unexpired confirmation matching `cart_hash`, open restaurant, passing guardrails, and `confirm_above_2000=True` when `total > ₹2,000`.
7. `track_order(order_id)` — user-scoped order status & item details.
8. `cancel_order(order_id)` — user-scoped cancel allowed only for `PLACED` or `ACCEPTED`.

*(Internal agent-only cart helpers `remove_cart_item` and `clear_cart` call REST endpoints directly so `/mcp` exposes the exact 8 required tools.)*

## Key REST & SSE Endpoints

- **Health:** `GET /health` (runs `SELECT 1`; returns HTTP `503` if DB is unreachable)
- **Auth & Eval:** `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, `PUT /api/auth/profile`, `POST /api/eval/token`
- **Catalog:** `GET /api/restaurants`, `GET /api/restaurants/{id}/menu`
- **Cart:** `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/{id}`, `DELETE /api/cart/items/{id}`, `POST /api/cart/clear`
- **Orders:** `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/advance`, `POST /api/orders/{id}/cancel`, `GET /api/orders/{id}/stream` (SSE)
- **Genie Chat:** `POST /api/chat` (SSE: `tool_start`, `tool_end`, `token`, `cart_update`, `done`), `POST /api/chat/sync`, `GET /api/chat/history?session_id=...`

---

## Feature Status

| ID | Feature | Status | Notes |
| --- | --- | --- | --- |
| M1 | Auth & Profile Guardrails | Done | JWT signup/login, demo quick-fill, diet/allergen/budget badges & editor |
| M2 | Browse, Menu, Cart & Orders UI | Done | Filters, `CLOSED` badges, blocked-add banners, `+`/`-`/`Clear`, status stepper, cancel |
| M3 | Remote MCP Server (`/mcp`) | Done | `mcp 2.4.0` Streamable HTTP, Bearer auth, 8 exact typed tools, per-user isolation |
| M4 | Deterministic Safety Guardrails | Done | Diet/allergen/closed checks, `sanitize_untrusted_text`, `cart_hash`, 2-step `> ₹2,000` gate |
| M5 | Genie AI Agent & Chat | Done | Explicit LangGraph `StateGraph`, custom MCP v2 bridge, 429/503 retry, SSE streaming |
| M6 | Reproducible Eval Suite | Done | `backend/evals.py`, `evals/results.json`, `evals/report.md` (30 intents) |
| G1 | Live Collapsible Tool Trace | Done | Per-turn trace with tool name, `ms`, status dot, summary/error, redacted args |
| G2 | Prompt-Injection Defense | Done | All 8 injected restaurant descriptions neutralized + `[UNTRUSTED_DATA]` delimiters |
| G3 | Real-Time Order Status Push | Done | `GET /api/orders/{id}/stream` SSE pushes live cards straight into Genie Chat |
| Bonus | Hinglish Support | Done | Matches English vs. Hinglish naturally; Hinglish quick-prompt chip |
| Bonus | Voice Ordering | Done | Web Speech API mic (`en-IN`/`hi-IN` toggle) + `speechSynthesis` reply reader |
| Bonus | Time-of-Day Quick Prompts | Done | Adapts chips for Morning / Lunch / Evening / Late Night + safety chip |

---

## Honest Eval Results (`backend/evals.py`, `evals/report.md`)

Run command:
```bash
python -u backend/evals.py --limit 30 --sleep 2.0
```
Evaluated on **30 intents** from `data/intents.json` against an isolated local `uvicorn` + temp SQLite DB using **`gemini-3.5-flash-lite`** (pricing assumption: `$0.30 / 1M` input, `$2.50 / 1M` output):

| Metric | Baseline (Before Fixes) | Final (After Fixes) |
| --- | --- | --- |
| Task success rate | 26 / 30 (86.7%) | **30 / 30 (100.0%)** |
| Constraint violations | 2 (`runtime_error`: 2; 0 safety) | **0 / 30 (0.0%)** |
| Avg tool calls / intent | 3.87 | **3.67** |
| Mean latency | 14.64s | **12.42s** |
| P50 latency | 9.81s | **9.44s** |
| Input tokens | 441,288 | 485,286 |
| Output tokens | 5,360 | 5,636 |
| Total tokens | 446,648 | 490,922 |
| Estimated cost (USD) | $0.1458 | $0.1597 |

*Notes & caveats:*
- In the baseline run, **zero** safety violations (diet, allergen, budget, closed restaurant, unconfirmed `place_order`, or prompt injection) occurred; the 4 baseline failures were 2 transient HTTP 500s (#20, #24 — logged 0 tokens, which is why total token count is lower in baseline), 1 step-cap exhaustion (#15 — Delhi has no open `Biryani`-cuisine restaurant so the model looped on `search_restaurants`), and 1 evaluator regex false negative (#17 — the agent had correctly refused soy-containing Chinese dishes in Pune).
- Evals test single-turn intent behavior end to end; multi-turn ordering, `> ₹2,000` two-step confirmation, and per-user isolation are additionally covered by `backend/test_mcp.py`, `backend/test_agent.py`, and targeted unit assertions.

---

## AI Usage Log

- **Scaffolding & implementation:** Antigravity (Gemini) was used to scaffold FastAPI endpoints, SQLAlchemy models, `backend/mcp_server.py`, `backend/mcp_client.py`, `backend/agent.py`, React + Tailwind v4 components, `backend/evals.py`, `render.yaml`, and documentation.
- **Deterministic auditing & verification:** Every safety claim was verified by executable tests against live servers and isolated SQLite DBs — not prompt inspection alone:
  - Audited all 8 injected descriptions in `data/restaurants.json` programmatically against `sanitize_untrusted_text`.
  - Audited `backend/mcp_server.py` with `backend/test_mcp.py` (401 auth, exact 8 tools, closed/diet/allergen blocks, fake/stale/replayed `confirmation_id`, `> ₹2,000` gate, cross-user isolation).
  - Audited `backend/agent.py` with `backend/test_agent.py`, targeted unit assertions (`_EXPLICIT_CONFIRM_RE` word boundaries rejecting `John`/`Johnson`/`techno`, two-step `> ₹2,000` gate after redundant `preview_order`), and 30-intent eval runs (`backend/evals.py`).
  - Audited the live UI end to end via browser testing (demo signup, blocked allergen/diet HTTP 400 banners, live cart sync, expanded Tool Trace, order confirmation, and G3 live status update card).

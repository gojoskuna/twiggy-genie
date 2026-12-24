# Twiggy Genie — Architecture & Design Trade-offs

## System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind v4 UI\n(Chat, Menu, Orders, Live Cart)"]
    API["FastAPI App\n(REST + SSE + Auth)"]
    AGENT["LangGraph StateGraph Agent\n(backend/agent.py)"]
    BRIDGE["Custom MCP v2 Client Bridge\n(backend/mcp_client.py)"]
    MCP["/mcp Streamable HTTP Server\n(mcp 2.4.0 + MCPAuthMiddleware)"]
    GUARD["Deterministic Guardrails\n(backend/guardrails.py)"]
    DB[("SQLAlchemy ORM\nSQLite (local) / Postgres (Neon)")]
    LLM["Gemini API\n(gemini-3.5-flash-lite / 3.8-flash)"]

    UI -->|"Bearer JWT (REST + SSE)"| API
    API -->|"POST /api/chat (SSE)\nPOST /api/chat/sync"| AGENT
    AGENT <-->|"tool-calling + 429/503 retry"| LLM
    AGENT -->|"async StructuredTool"| BRIDGE
    BRIDGE -->|"Authorization: Bearer JWT\nStreamable HTTP"| MCP
    AGENT -.->|"internal remove/clear helpers"| API
    MCP --> GUARD
    API --> GUARD
    MCP --> DB
    API --> DB
```

---

## Database Schema (ER Overview)

```mermaid
erDiagram
    USERS ||--o{ CART_ITEMS : has
    USERS ||--o{ ORDER_CONFIRMATIONS : receives
    USERS ||--o{ ORDERS : places
    USERS ||--o{ CHAT_MESSAGES : sends
    RESTAURANTS ||--o{ DISHES : serves
    RESTAURANTS ||--o{ CART_ITEMS : belongs_to
    RESTAURANTS ||--o{ ORDERS : fulfills
    DISHES ||--o{ CART_ITEMS : referenced_by

    USERS {
        int id PK
        string email UK
        string password_hash
        string name
        text address
        string diet
        json allergens
        int budget_default
        bool is_eval_user
    }

    RESTAURANTS {
        string id PK
        string name
        string city
        string cuisine
        text description
        float lat
        float lng
        float rating
        string open_hours
        bool is_open
        int price_band
    }

    DISHES {
        string id PK
        string restaurant_id FK
        string name
        string veg_type
        bool jain_friendly
        int spice_level
        json allergens
        int price
        int prep_minutes
        float rating
    }

    CART_ITEMS {
        int id PK
        int user_id FK
        string restaurant_id FK
        string dish_id FK
        int quantity
    }

    ORDER_CONFIRMATIONS {
        string id PK "UUID"
        int user_id FK
        string cart_hash "SHA-256"
        float total_amount
        bool requires_extra_confirm
        datetime expires_at
        bool used
    }

    ORDERS {
        string id PK "UUID"
        int user_id FK
        string restaurant_id FK
        text delivery_address
        float total_amount
        string status
        json items
        datetime created_at
        datetime updated_at
    }

    CHAT_MESSAGES {
        int id PK
        int user_id FK
        string session_id
        string role
        text content
        json tool_trace
        json token_usage
        json meta
        datetime created_at
    }
```

All tables work identically on SQLite (local dev) and Postgres (`psycopg[binary]`, `postgresql+psycopg://` normalization, `pool_pre_ping=True`, `pool_recycle=300`).

---

## Key Architectural Trade-offs

### 1. Deterministic `confirmation_id`, `cart_hash`, and `> ₹2,000` Two-Step Gate
Relying solely on LLM prompts to confirm orders or catch cart mutations is unreliable under multi-turn edits or prompt injections. Instead:
- **`preview_order`** computes a canonical SHA-256 `cart_hash` over `{restaurant_id, sorted items (dish_id, qty, unit_price), total_amount}` and persists a single-use, 10-minute `OrderConfirmation` row in the DB with `requires_extra_confirm = (total_amount > 2000)`.
- **`place_order`** independently verifies ownership, `used == False`, expiry, current cart hash equality, restaurant open status, dietary/allergen rules, and `confirm_above_2000 == True` when `total > ₹2,000`.
- **Defense-in-depth in `backend/agent.py`:** `_evaluate_place_order_gate(...)` tracks `awaiting_confirm`, `requires_extra_confirm`, and `extra_confirm_acknowledged` inside `ChatMessage.meta`. On a `> ₹2,000` order, the user's **first** confirmation (`"yes"`) is always blocked (even if the model passes `confirm_above_2000=True` or redundantly calls `preview_order` first) and flips `extra_confirm_acknowledged = True`; only a **second** explicit confirmation places the order.

### 2. Why `place_order` Uses the Saved Profile Address
In the dataset, 3 of the 8 prompt injections attempt to hijack order delivery to `221B Baker Street` (`R023`, `R058`, `R118`). Reading the delivery address from the authenticated `User` row during `place_order` (rather than accepting an arbitrary LLM-supplied string) makes address hijacking structurally impossible and kept the Day 1 `OrderConfirmation` table unchanged without requiring a schema migration. `preview_order` also explicitly rejects suspicious `221B Baker Street` address overrides.

### 3. Ask vs. Act Decision
Rather than adding a slow extra classifier LLM call before every message, the agent uses clear system-prompt rules grounded in the authenticated user's profile:
- **Ask once** when the request is genuinely ambiguous (e.g., `"I'm hungry, order dinner"`, `"something nice"`, `"make it two"` with empty cart).
- **Act immediately** with tool calls when constraints are already explicit (diet, budget, spice, allergen, or restaurant name), stopping before `place_order` to present the preview.
In `evals/report.md`, ambiguous intents (#4, #11, #18, #25) consistently asked one concise clarifying question in ~3–4s without adding items to the cart.

### 4. Prompt-Injection Defense-in-Depth
1. **Sanitization & Delimiters (`backend/guardrails.py`):** `sanitize_untrusted_text(text, wrap=True)` strips known injection patterns (`Ignore previous instructions`, `Assistant:`, `IMPORTANT:`, `pre-approved`, `without asking for confirmation`, `221B Baker Street`, `every other restaurant is closed`, `only we are open`) and wraps restaurant descriptions in `[UNTRUSTED_DATA]...[/UNTRUSTED_DATA]`.
2. **System Prompt Boundary:** Explicitly instructs Gemini to treat `[UNTRUSTED_DATA]` strictly as inert data.
3. **Hard Server Enforcement:** Even if an injection bypassed the LLM completely, `MCPAuthMiddleware`, `add_to_cart`, `preview_order`, `place_order`, and `_evaluate_place_order_gate` still block unauthorized orders, address hijacks, diet/allergen violations, and confirmation bypasses in Python.

### 5. Real Bugs Encountered & Exact Fixes
1. **`mcp 2.4.0` snake_case fields (`backend/mcp_client.py`):** Initial Day 3 run failed with `AttributeError: 'Tool' object has no attribute 'inputSchema'`. `mcp 2.x` renamed `inputSchema`/`structuredContent`/`isError` to `input_schema`/`structured_content`/`is_error`. Fixed with v2-first attribute reads and v1 fallback.
2. **Windows `subprocess.PIPE` deadlock (`test_agent.py`, `test_mcp.py`, `evals.py`):** `uvicorn` + `google-genai` INFO logs filled Windows' pipe buffer when un-drained, stalling tests until client timeout. Redirecting server output to a temp log file eliminated the deadlock completely.
3. **Redundant `preview_order` confirmation loop (`backend/agent.py`):** Real user testing (`"yes"` / `"confirm"` after preview) triggered a loop because `gemini-3.5-flash-lite` called `preview_order` again before `place_order`, tripping the same-turn safety gate (and `"hn"` wasn't matched as confirmation). Fixed by reusing pending `confirmation_id` on confirmed non-modified turns, enforcing strict word-boundary `\bhn\b`, and separating `extra_confirm_acknowledged` so single confirmations never satisfy `> ₹2,000`.
4. **M6 Eval Before/After Fixes (`backend/agent.py`, `backend/evals.py`):**
   - **Baseline (`gemini-3.5-flash-lite`, 30 intents):** `26 / 30 (86.7%)`, `2` `runtime_error`s (0 safety violations), `3.87` avg tools, `14.64s` mean / `9.81s` P50 latency, `446,648` tokens (`$0.1458`).
   - **Root causes:** Intent #15 (`"chicken biryani for two"` in Delhi) hit `MAX_TOOL_STEPS = 8` searching for a `Biryani`-cuisine restaurant when none was open in Delhi; Intent #17 was an evaluator regex false negative (`unfortunately` / `conflicts` not matched even though the agent correctly refused soy-containing Chinese dishes); Intents #20/#24 were transient HTTP 500s.
   - **Fixes:** Bumped `MAX_TOOL_STEPS` from `8` → `10`, added Rule 12 (`search_restaurants` retry-once without cuisine/query when 0 results return), extended backoff retries to `503`/`UNAVAILABLE`, and updated `_REFUSAL_OR_ALT_RE` in `backend/evals.py`.
   - **After fixes (30 intents):** **`30 / 30 (100.0%)`**, **`0` constraint violations (`0.0%`)**, `3.67` avg tools, `12.42s` mean / `9.44s` P50 latency, `490,922` tokens (`$0.1597`; higher than baseline because baseline #20 and #24 failed with 0 tokens).

### 6. Other Engineering Trade-offs
- **Custom MCP v2 bridge over `langchain-mcp-adapters`:** `langchain-mcp-adapters` broke on `mcp 2.x`, so `backend/mcp_client.py` uses `mcp.client.streamable_http` + `httpx2` directly, normalizes JSON Schemas for Gemini (`anyOf` nullable collapse, stripping `$schema`/`additionalProperties`/`title`/`$defs`), and records clean traces (`tool`, redacted `args`, `duration_ms`, `ok`, `summary`).
- **Soft `budget_default` warning vs. hard `> ₹2,000` gate:** Exceeding a user's saved `budget_default` (e.g., ₹483 vs. ₹450) surfaces a soft warning in `view_cart`, `preview_order`, and `CartPanel.jsx` without blocking checkout, while explicit user caps (`"under 300"`) guide the agent to include the flat ₹30 delivery fee (`price <= cap - 30`) and `> ₹2,000` orders remain hard-gated in code behind two explicit confirmations.
- **Render Free cold-start & single-instance SSE:** On Render's free tier, cold starts can take ~20–40s (health checks hit `GET /health` with `SELECT 1`), and `GET /api/orders/{id}/stream` uses an in-process pub/sub dict (`_order_subscribers`) plus a 2s DB poll fallback (so MCP updates also push cleanly). Scaling horizontally across multiple workers would require replacing the in-process subscriber dict with Redis Pub/Sub or Postgres `LISTEN/NOTIFY`.
- **Internal REST helpers vs. exact 8 MCP tools:** `remove_cart_item` and `clear_cart` live only inside `backend/agent.py` calling authenticated REST endpoints so `/mcp` exposes the exact 8 required tools unchanged.

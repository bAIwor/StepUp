# Bakpao Ops Agent

**[Watch the walkthrough](https://youtu.be/VIDEO_ID)**

A zero-build Node.js + Express dashboard for **bAIwor Kitchen (`bakpao.my.id`)**. It compares a deterministic order parser with a live StepFun Step 5 decision engine, then applies confirmed orders to a resettable in-memory kitchen.

**StepUp Hackathon 2026 · Solo entrant: bAIwor · Team ID: `SU-BB08B074DE` · Core model: `step-5`**

## Problem & User Value

Small micro-bakeries such as **bAIwor Kitchen in Banyumas, Indonesia** receive messy natural-language chat orders with conditional substitutions, tight pickup deadlines, and strict budgets. Manual parsing can oversell low-stock SKUs, miss requests such as “if chocolate runs short, swap to cheese,” overload the 20-slot bamboo steamer, or accept orders below the intended gross margin.

Bakpao Ops Agent turns those chats into a reviewable operational decision in one screen. It helps a small kitchen:

- prevent overselling with live stock guardrails;
- preserve conditional substitution intent;
- calculate batches and realistic 25-minute-per-batch readiness;
- respect customer budgets and surface conflicts before confirmation;
- update inventory, ticket queue, revenue, COGS, gross profit, and margin after one confirmed action;
- copy a ready-to-send WhatsApp reply in English or Indonesian;
- show a clear **QRIS Payment Total (IDR)** on every confirmed ticket;
- reset to the exact initial state for repeatable demonstrations.

The result is less manual chat parsing, fewer avoidable kitchen errors, and faster, more consistent customer confirmation for a real Banyumas micro-bakery.

## Team & Role

- **Team:** bAIwor
- **Team ID:** `SU-BB08B074DE`
- **Role:** Solo entrant
- **Responsibilities:** product specification, full-stack implementation, Step 5 integration, deterministic baseline, UI/UX, automated tests, and hackathon documentation.

## Quick Start & Reproduction

Requirements: Node.js 18 or newer.

```bash
npm install
cp .env.example .env
# Edit .env and set STEPFUN_API_KEY
npm start
```

Open <http://localhost:3000>.

```env
STEPFUN_API_KEY=your_stepfun_api_key_here
STEPFUN_BASE_URL=https://api.stepfun.ai/v1
STEPFUN_MODEL=step-5
PORT=3000
```

`STEPFUN_API_KEY`, `STEPFUN_BASE_URL`, and `STEPFUN_MODEL` are read only by the Express server. The browser receives configuration status and the model name, never the API key. The app does not log credentials or automatically retry paid requests after a timeout.

### Reproduce the demo

1. Run `npm install && npm start`.
2. Click **Reset kitchen state**.
3. Click **Case 1 · Conditional swap**, then **Process with Step 5**.
4. Compare **Without Step 5** with **With Step 5**.
5. Review the Indonesian or English reply and click **Copy WhatsApp Reply**.
6. Click **Confirm & apply to kitchen** and inspect inventory, ticket queue, totals, and the QRIS payment badge.
7. Click **Generate ops advice** for the second Step 5 call.
8. Click **Reset kitchen state** and repeat with **Case 2 · Bulk stress**.
9. Use **Case 3 · Empty**, **Case 3 · Impossible**, and **Simulate API error** to verify graceful edge handling.

## Case Comparisons

### Case 1 — Conditional Substitution + Budget Cap

> Hi! Order 8 regular chocolate bakpao and 12 mini mung bean for 5pm pickup. If chocolate runs short, swap the missing ones to cheese. Max budget Rp 50,000 please!

| Aspect | Without Step 5 | With Step 5 |
|---|---|---|
| Parsing | Extracts 8 Chocolate Regular and 12 Mung Bean Mini | Understands the conditional cheese substitution |
| Stock | Requests 8 Chocolate Regular although only 5 remain | Uses at most the 5 available Chocolate Regular |
| Substitution | Ignored | Swaps the missing 3 to Cheese Regular when appropriate |
| Total | Rp 58,000 | Rp 58,000 for the full substituted set, or a clean adjusted/escalated proposal to respect Rp 50,000 |
| Steamer | 14 slots, 1 batch | Recomputes slots, batches, and readiness from resolved items |
| Budget | Flags `BUDGET_EXCEEDED` | Returns `within_budget` and a customer-safe decision |
| Failure badges | `OVERSOLD_SKU`, `IGNORED_SUBSTITUTION`, `BUDGET_EXCEEDED` | Stock-validated `SUBSTITUTE_AND_CONFIRM`, `SPLIT_BATCH`, or `ESCALATE` |

The baseline demonstrates the exact operational failure. Step 5 is expected to propose **5 Chocolate Regular + 3 Cheese Regular + 12 Mung Bean Mini**, explicitly identify the Rp 58,000 versus Rp 50,000 conflict, and either ask for confirmation or escalate with a clean budget-safe alternative.

### Case 2 — Rush-Hour Bulk Catering

> Need 25 regular cheese and 20 mini chocolate for an office meeting in 30 minutes, budget Rp 140,000.

| Aspect | Without Step 5 | With Step 5 |
|---|---|---|
| Parsing | Extracts 25 Cheese Regular and 20 Chocolate Mini | Resolves a stock-feasible set using live inventory |
| Stock | Requests 25 Cheese Regular although only 12 remain | Caps Cheese Regular at 12 or escalates |
| Subtotal | Rp 137,500 | Rp 92,000 for 12 Cheese Regular + 20 Chocolate Mini |
| Steamer | 35 slots, 2 batches | 22 slots, 2 batches |
| Readiness | 50 minutes | 50 minutes, which conflicts with the 30-minute request |
| Budget | Within Rp 140,000 | Within Rp 140,000 |
| Failure badges | `OVERSOLD_SKU`, `EXCEEDED_STEAMER_CAPACITY`, `IMPOSSIBLE_TIMELINE` | `SPLIT_BATCH` or `ESCALATE` with a realistic timeline |

The baseline exposes stock, capacity, and deadline failures. Step 5 must not promise an impossible 30-minute pickup; it should return a realistic split-batch plan or escalate.

## What Step 5 Does

Step 5 is used in two explicit server-side calls.

### 1. Core Decision Engine — `POST /api/process-order`

The server sends the customer message, live inventory, menu pricing/COGS, 20-slot steamer capacity, and 25-minute batch duration to `step-5`. The response is parsed as strict JSON and validated before display. The server recomputes authoritative totals from the menu and rejects unknown SKUs, invalid quantities, duplicate SKUs, and stock conflicts.

Returned decision fields include:

- `decision`: `ACCEPT`, `SUBSTITUTE_AND_CONFIRM`, `SPLIT_BATCH`, or `ESCALATE`;
- `resolved_items`, `substitutions`, subtotal, COGS, gross margin, slots, batches, and readiness;
- `within_budget`;
- `customer_reply_en` and `customer_reply_id`;
- `reasoning`.

The UI provides **Copy WhatsApp Reply** for both languages. Confirmation uses a server-held `preview_id`, so browser-supplied prices or totals cannot mutate kitchen state.

### 2. Ops Advisor — `POST /api/ops-advisor`

A second `step-5` call analyzes the updated ticket queue, remaining low-stock SKUs, and daily margin. It returns:

- batching priority;
- restock alerts;
- one concrete upsell or bundle suggestion;
- English and Indonesian operational summaries.

## Judging Rubric Mapping

| Criterion | Points | Implementation evidence |
|---|---:|---|
| User Value | 30 | Solves real `bakpao.my.id` Banyumas micro-bakery problems: overselling, missed substitutions, steamer overload, budget conflict, and slow chat confirmation |
| Completeness | 30 | End-to-end dashboard, live repeatable state, Reset, WhatsApp copy, QRIS total, graceful errors, two-command setup, and automated tests |
| Step 5 Contribution | 25 | Core decision engine plus second Ops Advisor call, side-by-side baseline comparison, strict JSON validation, and server-side guardrails |
| Step Code Workflow | 15 | Documented Task + Acceptance Criteria, iteration changes with rationale, and tests plus edge-case retest in the Step Code CLI Workflow section |

## Step Code CLI Workflow

### Stage 1 — Task + Acceptance Criteria

The task was to build a complete Bakpao Ops Agent inside `StepUp/` using Node.js, Express, and vanilla HTML/CSS/JS with no frontend build step. Acceptance criteria were:

- `npm install && npm start` serves the app on port 3000;
- all six SKUs and kitchen constraints match `SPEC.md`;
- Step 5 credentials remain server-side;
- `POST /api/process-order` returns strict structured JSON;
- the deterministic baseline runs alongside Step 5 with exact failure badges;
- confirmation updates inventory, queue, revenue, COGS, and margin;
- Ops Advisor performs a second Step 5 call;
- Reset restores initial state;
- empty input, impossible demand, and simulated API failure are safe;
- `npm test` verifies parser, validation, state updates, and errors.

### Stage 2 — Iteration Change + Rationale

The targeted usability and correctness iteration made three changes:

1. **Typo fix:** standardized `STEPAMER_CAPACITY` to `STEAMER_CAPACITY` across the menu, kitchen, baseline, Step 5 client, and tests. Rationale: prevent undefined capacity references and make the specification constraint explicit.
2. **Copy WhatsApp Reply:** added one-click copy controls for both Indonesian and English customer replies, with accessible success/failure feedback. Rationale: remove manual selection and speed up real customer communication.
3. **QRIS Payment Total badge:** added `qris_payment_total_idr` to confirmed tickets and displayed a clean **QRIS Payment Total (IDR)** badge. Rationale: give kitchen staff an unambiguous payment amount without rebuilding it from line items.

### Stage 3 — Tests + Retest / Edge Cases

The automated suite verifies:

- Case 1 and Case 2 baseline extraction and exact failure badges;
- empty and oversized input validation;
- inventory, revenue, COGS, margin, queue, and reset mutations;
- overselling, escalation, stale preview, and duplicate confirmation protection;
- simulated API failure with no state corruption and successful retry;
- strict Step 5 JSON parsing and authoritative total recomputation;
- unknown SKU and stock-conflict rejection;
- Ops Advisor structured output;
- credential non-exposure;
- the corrected `STEAMER_CAPACITY` export;
- confirmed-ticket QRIS total plus English and Indonesian reply fields.

Manual edge-case retest flow: reset, run each preset, submit empty input, simulate API failure, retry, confirm a valid preview, inspect the QRIS badge and copied reply, generate Ops Advisor, and reset again.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health |
| `GET` | `/api/config` | Non-secret Step 5 configuration status |
| `GET` | `/api/state` | Live kitchen snapshot |
| `POST` | `/api/process-order` | Baseline + Step 5 decision preview |
| `POST` | `/api/confirm-order` | Apply a server-held preview by `preview_id` |
| `POST` | `/api/ops-advisor` | Second Step 5 operations analysis |
| `POST` | `/api/reset` | Restore initial kitchen state |

Example order request:

```json
{
  "message": "Need 25 regular cheese and 20 mini chocolate for an office meeting in 30 minutes, budget Rp 140,000.",
  "simulateError": false
}
```

Example confirmation request:

```json
{
  "preview_id": "server-returned-preview-id"
}
```

## Verification

```bash
npm test
```

Kitchen state is intentionally in-memory so judges can repeat cases cleanly. Restarting the server or using **Reset kitchen state** restores the specification’s initial inventory and zeroes the queue and totals.

## Project Layout

```text
server.js             Express app and API routes
src/menu.js           Menu, pricing, constraints, text extraction
src/kitchen.js        In-memory kitchen state, QRIS total, and confirmation guardrails
src/baseline.js       Deterministic comparison parser
src/stepfun.js        Server-only Step 5 client and JSON validation
public/index.html     Dashboard markup
public/styles.css     Responsive vanilla CSS
public/app.js         Vanilla browser client, WhatsApp copy controls, and ticket rendering
test/app.test.js      Automated tests
```

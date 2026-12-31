# Bakpao Ops Agent — Specification (`bakpao.my.id` · bAIwor Kitchen)

**StepUp Hackathon 2026** · Team `bAIwor` (`SU-BB08B074DE`) · Solo Entrant  
**Core Runtime Model:** `step-5` (`https://api.stepfun.ai/v1`)  
**Build Tool:** Step Code CLI (`step`)

---

## 1. Real-World Problem
Small micro-bakeries like **bAIwor Kitchen (`bakpao.my.id`, Banyumas, Indonesia)** receive messy, natural-language chat orders containing conditional substitutions, tight pickup deadlines, and strict budgets. Manual parsing leads to:
- Overselling low-stock SKUs
- Missing conditional swap requests (*"if chocolate runs short, swap to cheese"*)
- Overloading limited bamboo steamer slots (`20 slots/batch`, `25 min/batch`)
- Selling orders that breach gross margin targets or customer budgets

---

## 2. Menu, Pricing & Kitchen Constraints
| Flavor | Size | Price (IDR) | COGS (IDR) | Steamer Slots | Initial Stock |
|---|---|---:|---:|---:|---:|
| Chocolate (`Coklat`) | Regular | 3,500 | 1,900 | 1.0 | **5** *(intentionally low for Case 1)* |
| Chocolate (`Coklat`) | Mini | 2,500 | 1,350 | 0.5 | 24 |
| Mung Bean (`Kacang Ijo`) | Regular | 3,500 | 1,900 | 1.0 | 15 |
| Mung Bean (`Kacang Ijo`) | Mini | 2,500 | 1,350 | 0.5 | 20 |
| Cheese (`Keju`) | Regular | 3,500 | 1,900 | 1.0 | 12 |
| Cheese (`Keju`) | Mini | 2,500 | 1,350 | 0.5 | 18 |

- **Bamboo Steamer Capacity:** `20 slots / batch` (`25 minutes / batch`)
- **Reset Kitchen State:** One-click button restores initial stock, queue, revenue, and margin totals so judges can repeat tests cleanly.

---

## 3. Architecture (Simple, Reproducible, Zero Secret Leaks)
- **Backend:** Lightweight Node.js + Express server reading `STEPFUN_API_KEY`, `STEPFUN_BASE_URL`, `STEPFUN_MODEL`, and `PORT` strictly from server-side `.env` (never exposed to client code).
- **Frontend:** Clean single-page vanilla HTML/CSS/JS dashboard (zero frontend build step — judges run `npm install && npm start`).
- **Two Runtime `step-5` Calls:**
  1. **`POST /api/process-order` (Core AI Decision Engine #1):** Sends messy chat order + live inventory + menu pricing/COGS + steamer capacity to `step-5`. Returns strict JSON:
     - `decision`: `"ACCEPT" | "SUBSTITUTE_AND_CONFIRM" | "SPLIT_BATCH" | "ESCALATE"`
     - `resolved_items`: SKU list, qty, unit price, unit COGS, steamer slots
     - `substitutions`: array explaining exact swaps made
     - `subtotal_idr`, `cogs_idr`, `gross_margin_pct`, `total_steamer_slots`, `batches_needed`, `est_ready_minutes`
     - `within_budget`: boolean
     - `customer_reply_en` & `customer_reply_id`: polite ready-to-send confirmations
     - `reasoning`: clear step-by-step explanation
     - When user clicks **Confirm & Apply to Kitchen**, updates live inventory, ticket queue, revenue, and margin state.
  2. **`POST /api/ops-advisor` (Additional AI Feature #2):** Second `step-5` call analyzing the updated ticket queue, remaining low-stock SKUs, and daily margin. Returns batching priority, restock alerts, and one concrete upsell/bundle suggestion to improve profit and workflow.
- **Deterministic Baseline ("Without Step 5"):** Runs locally alongside Step 5 using simple keyword/regex matching:
  - Extracts naive flavor/size counts
  - Ignores conditional substitutions, budget caps, and steamer batch limits
  - Displays exact failure badges (`OVERSOLD_SKU`, `IGNORED_SUBSTITUTION`, `EXCEEDED_STEAMER_CAPACITY`, etc.) for instant side-by-side comparison.

---

## 4. Built-In Verification Cases (Presets)
1. **Case 1 — Conditional Substitution + Budget Cap:**
   > `Hi! Order 8 regular chocolate bakpao and 12 mini mung bean for 5pm pickup. If chocolate runs short, swap the missing ones to cheese. Max budget Rp 50,000 please!`
   - Expected: Chocolate Regular stock is `5`, so **Step 5** swaps `3` to Cheese Regular (`5 Choc Reg + 3 Cheese Reg + 12 Mung Mini`), total `Rp 58,000` → detects budget conflict OR proposes trimming/adjusting cleanly to stay within `Rp 50,000` with `SUBSTITUTE_AND_CONFIRM` / `ESCALATE`.
2. **Case 2 — Rush-Hour Bulk Catering (Stock & Steamer Stress):**
   > `Need 25 regular cheese and 20 mini chocolate for an office meeting in 30 minutes, budget Rp 140,000.`
   - Expected: Hits both Cheese Regular stock (`12`) and single-batch steamer limit (`20 slots`). **Step 5** cleanly returns `SPLIT_BATCH` or `ESCALATE` with realistic alternatives.
3. **Case 3 — Edge & Failure Handling:**
   - Empty message validation (no crash, friendly message)
   - Impossible order: `1000 bakpao in 2 minutes for Rp 5,000` → safe `ESCALATE`
   - **Simulate API Error** toggle → clean error banner, no state corruption, retry works.

---

## 5. Acceptance Criteria
- [ ] `npm install && npm start` starts cleanly on `http://localhost:3000` with `.env.example` documented.
- [ ] `STEPFUN_API_KEY` is read **only** on the server; never printed, logged, or sent to the browser.
- [ ] Side-by-side panel clearly compares **Without Step 5** (naive baseline) vs **With Step 5** (live decision).
- [ ] Confirming an order mutates live inventory, steamer queue, revenue, and margin totals.
- [ ] **Ops Advisor** calls `step-5` a second time and produces actionable batching, restock, and upsell advice.
- [ ] Reset Kitchen State restores initial stock & queue cleanly for repeatable tests.
- [ ] Empty input, impossible order, and simulated API failure are handled gracefully without crashing.
- [ ] Automated test script (`npm test`) verifies baseline parser, validation, state updates, and error handling.

---

## 6. StepUp Hackathon Judging Rubric Mapping (100/100)
| Criterion | Points | How Bakpao Ops Agent Satisfies It |
|---|---:|---|
| **User Value** | 30 | Real Banyumas micro-bakery problem (`bakpao.my.id`), measurable time/error/margin savings, verified on Case 1 & Case 2 |
| **Completeness** | 30 | Full end-to-end dashboard, live repeatable state + Reset button, graceful error/edge-case handling, 2-command setup |
| **Step 5 Contribution** | 25 | Core `step-5` decision drives inventory/queue; side-by-side Without vs With Step 5 comparison; 2nd `step-5` Ops Advisor call |
| **Step Code Workflow** | 15 | Built directly in Step Code CLI across 3 recorded stages: Task+AC → Feature iteration+rationale → Tests+edge-case retest |

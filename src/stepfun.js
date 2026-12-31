'use strict';

const { SKU_MAP, STEAMER_CAPACITY, MINUTES_PER_BATCH, extractBudgetIdr } = require('./menu');
const { calculateTotals } = require('./kitchen');

class StepFunError extends Error {
  constructor(message, status = 502, code = 'STEPFUN_ERROR') {
    super(message);
    this.name = 'StepFunError';
    this.status = status;
    this.code = code;
  }
}

function parseJsonContent(content) {
  if (typeof content !== 'string' || !content.trim()) throw new StepFunError('Step 5 returned an empty response.', 502, 'EMPTY_AI_RESPONSE');
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new StepFunError('Step 5 did not return valid JSON. Please try again.', 502, 'INVALID_AI_JSON');
  }
}

function text(value, fallback = '') {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((part) => typeof part === 'string' ? part : JSON.stringify(part)).join('\n');
  return fallback;
}

function normalizePlan(raw, message, context) {
  const allowed = new Set(['ACCEPT', 'SUBSTITUTE_AND_CONFIRM', 'SPLIT_BATCH', 'ESCALATE']);
  if (!allowed.has(raw.decision)) throw new StepFunError('Step 5 returned an invalid decision.', 502, 'INVALID_AI_SCHEMA');
  if (!Array.isArray(raw.resolved_items)) throw new StepFunError('Step 5 returned no item list.', 502, 'INVALID_AI_SCHEMA');
  if (!Array.isArray(raw.substitutions)) throw new StepFunError('Step 5 returned no substitutions list.', 502, 'INVALID_AI_SCHEMA');
  if (raw.resolved_items.length === 0 && raw.decision !== 'ESCALATE') throw new StepFunError('Step 5 returned an empty order.', 502, 'INVALID_AI_SCHEMA');
  if (!text(raw.customer_reply_en) || !text(raw.customer_reply_id) || !text(raw.reasoning)) {
    throw new StepFunError('Step 5 omitted required replies or reasoning.', 502, 'INVALID_AI_SCHEMA');
  }

  const seen = new Set();
  const resolved_items = raw.resolved_items.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new StepFunError('Step 5 returned an invalid item.', 502, 'INVALID_AI_SCHEMA');
    const item = SKU_MAP.get(entry.sku);
    if (!item) throw new StepFunError(`Step 5 selected an unknown SKU: ${entry.sku}.`, 502, 'INVALID_AI_SCHEMA');
    if (!Number.isInteger(entry.qty) || entry.qty <= 0 || entry.qty > 10000) throw new StepFunError(`Step 5 returned an invalid quantity for ${item.sku}.`, 502, 'INVALID_AI_SCHEMA');
    if (seen.has(item.sku)) throw new StepFunError(`Step 5 duplicated ${item.sku}.`, 502, 'INVALID_AI_SCHEMA');
    seen.add(item.sku);
    return {
      sku: item.sku,
      flavor: item.flavor,
      size: item.size,
      qty: entry.qty,
      unit_price_idr: item.price_idr,
      unit_cogs_idr: item.cogs_idr,
      steamer_slots: item.steamer_slots
    };
  });

  if (raw.decision !== 'ESCALATE') {
    const stock = new Map(context.inventory.map((entry) => [entry.sku, entry.stock]));
    for (const item of resolved_items) {
      if (item.qty > (stock.get(item.sku) || 0)) {
        throw new StepFunError(`Step 5 proposed more ${item.flavor} ${item.size} than available stock. No kitchen changes were made.`, 409, 'AI_STOCK_CONFLICT');
      }
    }
  }

  const totals = calculateTotals(resolved_items);
  const budget = extractBudgetIdr(message);
  const substitutions = Array.isArray(raw.substitutions) ? raw.substitutions.map((entry) => {
    if (!entry || typeof entry !== 'object' || !SKU_MAP.has(entry.from_sku) || !SKU_MAP.has(entry.to_sku) || !Number.isInteger(entry.qty) || entry.qty <= 0) {
      throw new StepFunError('Step 5 returned an invalid substitution.', 502, 'INVALID_AI_SCHEMA');
    }
    return {
      from_sku: entry.from_sku,
      to_sku: entry.to_sku,
      qty: entry.qty,
      reason: text(entry.reason, 'Customer-approved conditional substitution.')
    };
  }) : [];
  let decision = raw.decision;
  if (decision === 'ACCEPT' && totals.batches_needed > 1) decision = 'SPLIT_BATCH';

  return {
    decision,
    resolved_items,
    substitutions,
    ...totals,
    within_budget: budget === null ? true : totals.subtotal_idr <= budget,
    budget_idr: budget,
    customer_reply_en: text(raw.customer_reply_en),
    customer_reply_id: text(raw.customer_reply_id),
    reasoning: text(raw.reasoning)
  };
}

function normalizeAdvisor(raw) {
  if (!Array.isArray(raw.batching_priority) || !Array.isArray(raw.restock_alerts) || !raw.upsell_suggestion || typeof raw.upsell_suggestion !== 'object') {
    throw new StepFunError('Step 5 returned an invalid Ops Advisor response.', 502, 'INVALID_AI_SCHEMA');
  }
  return {
    batching_priority: raw.batching_priority.map((entry) => ({
      ticket_id: text(entry.ticket_id),
      batch_number: Number(entry.batch_number) || 0,
      reason: text(entry.reason)
    })),
    restock_alerts: raw.restock_alerts.map((entry) => ({
      sku: text(entry.sku),
      current_stock: Number(entry.current_stock) || 0,
      suggested_restock: Number(entry.suggested_restock) || 0,
      reason: text(entry.reason)
    })),
    upsell_suggestion: {
      title_en: text(raw.upsell_suggestion.title_en),
      title_id: text(raw.upsell_suggestion.title_id),
      description_en: text(raw.upsell_suggestion.description_en),
      description_id: text(raw.upsell_suggestion.description_id),
      estimated_margin_gain_idr: Number(raw.upsell_suggestion.estimated_margin_gain_idr) || 0
    },
    summary_en: text(raw.summary_en),
    summary_id: text(raw.summary_id)
  };
}

function createStepFunClient(env = process.env, fetchImpl = globalThis.fetch) {
  const apiKey = env.STEPFUN_API_KEY;
  const baseUrl = env.STEPFUN_BASE_URL || 'https://api.stepfun.ai/v1';
  const model = env.STEPFUN_MODEL || 'step-5';

  function assertConfigured() {
    if (!apiKey) throw new StepFunError('Step 5 is not configured. Add STEPFUN_API_KEY to the server-side .env file.', 503, 'MISSING_API_KEY');
    if (typeof fetchImpl !== 'function') throw new StepFunError('This Node.js runtime does not provide fetch.', 503, 'FETCH_UNAVAILABLE');
  }

  async function request(systemPrompt, userPayload) {
    assertConfigured();
    let endpoint;
    try {
      endpoint = new URL('chat/completions', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
      if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('protocol');
    } catch {
      throw new StepFunError('STEPFUN_BASE_URL must be a valid HTTP(S) URL.', 503, 'INVALID_BASE_URL');
    }

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 2200,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(userPayload) }
          ]
        }),
        signal: AbortSignal.timeout(60000)
      });
    } catch (error) {
      if (error && error.name === 'TimeoutError') throw new StepFunError('Step 5 timed out. Please retry manually; no paid retry was attempted.', 504, 'AI_TIMEOUT');
      throw new StepFunError('Could not reach Step 5. Check server network settings and retry.', 502, 'AI_NETWORK_ERROR');
    }

    if (!response.ok) throw new StepFunError(`Step 5 API request failed (HTTP ${response.status}). Please retry.`, 502, 'AI_HTTP_ERROR');
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new StepFunError('Step 5 returned an unreadable response.', 502, 'INVALID_AI_RESPONSE');
    }
    const content = payload?.choices?.[0]?.message?.content;
    return parseJsonContent(content);
  }

  return {
    isConfigured: Boolean(apiKey),
    model,
    async processOrder(message, context) {
      const system = `You are Bakpao Ops Agent for bAIwor Kitchen. Return STRICT JSON only matching this shape:
{"decision":"ACCEPT|SUBSTITUTE_AND_CONFIRM|SPLIT_BATCH|ESCALATE","resolved_items":[{"sku":"CHOCOLATE_REGULAR","qty":5}],"substitutions":[{"from_sku":"CHOCOLATE_REGULAR","to_sku":"CHEESE_REGULAR","qty":3,"reason":"..."}],"subtotal_idr":0,"cogs_idr":0,"gross_margin_pct":0,"total_steamer_slots":0,"batches_needed":0,"est_ready_minutes":0,"within_budget":true,"customer_reply_en":"...","customer_reply_id":"...","reasoning":"..."}
Rules: use only menu SKUs and live stock; never oversell. Honor conditional substitutions. Each batch holds ${STEAMER_CAPACITY} slots and takes ${MINUTES_PER_BATCH} minutes. Use SPLIT_BATCH when multiple batches are needed. Respect the customer budget; if impossible, return ESCALATE with a polite explanation and no items. Numeric totals may be included but the server recomputes them. customer_reply_id must be natural Indonesian; customer_reply_en natural English. Explain clearly and concisely.`;
      const raw = await request(system, { customer_message: message, kitchen: context });
      return normalizePlan(raw, message, context);
    },
    async opsAdvisor(context) {
      const system = `You are the bAIwor Kitchen operations advisor. Return STRICT JSON only:
{"batching_priority":[{"ticket_id":"BKO-0001","batch_number":1,"reason":"..."}],"restock_alerts":[{"sku":"CHEESE_REGULAR","current_stock":5,"suggested_restock":12,"reason":"..."}],"upsell_suggestion":{"title_en":"...","title_id":"...","description_en":"...","description_id":"...","estimated_margin_gain_idr":0},"summary_en":"...","summary_id":"..."}
Use the live queue, stock, and daily margin. Give practical batching order, low-stock restock alerts, and one concrete profitable bundle. Do not invent unavailable SKUs.`;
      return normalizeAdvisor(await request(system, { kitchen: context }));
    }
  };
}

module.exports = { createStepFunClient, StepFunError, parseJsonContent, normalizePlan };

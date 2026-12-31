'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createKitchen } = require('../src/kitchen');
const { parseBaseline } = require('../src/baseline');
const { STEAMER_CAPACITY } = require('../src/menu');
const { createStepFunClient, StepFunError, parseJsonContent } = require('../src/stepfun');
const { createApp, validateMessage } = require('../server');

const CASE_ONE = 'Hi! Order 8 regular chocolate bakpao and 12 mini mung bean for 5pm pickup. If chocolate runs short, swap the missing ones to cheese. Max budget Rp 50,000 please!';
const CASE_TWO = 'Need 25 regular cheese and 20 mini chocolate for an office meeting in 30 minutes, budget Rp 140,000.';

function sampleDecision(overrides = {}) {
  return {
    decision: 'SUBSTITUTE_AND_CONFIRM',
    resolved_items: [
      { sku: 'CHOCOLATE_REGULAR', qty: 5 },
      { sku: 'CHEESE_REGULAR', qty: 3 },
      { sku: 'MUNG_BEAN_MINI', qty: 12 }
    ],
    substitutions: [{ from_sku: 'CHOCOLATE_REGULAR', to_sku: 'CHEESE_REGULAR', qty: 3, reason: 'Chocolate stock is low.' }],
    subtotal_idr: 58000,
    cogs_idr: 31400,
    gross_profit_idr: 26600,
    gross_margin_pct: 45.86,
    total_steamer_slots: 14,
    batches_needed: 1,
    est_ready_minutes: 25,
    within_budget: false,
    customer_reply_en: 'Your order is ready to confirm.',
    customer_reply_id: 'Pesanan Anda siap dikonfirmasi.',
    reasoning: 'Five chocolate remain, so three are swapped to cheese.',
    ...overrides
  };
}

function fakeStepFun() {
  return {
    isConfigured: true,
    model: 'step-5',
    async processOrder() { return sampleDecision(); },
    async opsAdvisor() {
      return {
        batching_priority: [{ ticket_id: 'BKO-0001', batch_number: 1, reason: 'Earliest pickup first.' }],
        restock_alerts: [{ sku: 'CHOCOLATE_REGULAR', current_stock: 0, suggested_restock: 10, reason: 'Low stock.' }],
        upsell_suggestion: { title_en: 'Tea bundle', title_id: 'Paket teh', description_en: 'Add tea.', description_id: 'Tambah teh.', estimated_margin_gain_idr: 4000 },
        summary_en: 'Restock chocolate first.',
        summary_id: 'Restok cokelat terlebih dahulu.'
      };
    }
  };
}

async function withServer(run, options = {}) {
  const app = createApp(options);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(base, path, body) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, payload: await response.json() };
}

test('baseline parser extracts Case 1 and exposes exact failure badges', () => {
  const kitchen = createKitchen();
  const result = parseBaseline(CASE_ONE, kitchen.snapshot());
  assert.deepEqual(result.resolved_items.map(({ sku, qty }) => [sku, qty]), [
    ['CHOCOLATE_REGULAR', 8],
    ['MUNG_BEAN_MINI', 12]
  ]);
  assert.equal(result.subtotal_idr, 58000);
  assert.deepEqual(result.failure_badges, ['OVERSOLD_SKU', 'IGNORED_SUBSTITUTION', 'BUDGET_EXCEEDED']);
});

test('baseline parser detects bulk stock, steamer, and timeline failures', () => {
  const kitchen = createKitchen();
  const result = parseBaseline(CASE_TWO, kitchen.snapshot());
  assert.equal(result.subtotal_idr, 137500);
  assert.equal(result.total_steamer_slots, 35);
  assert.equal(result.batches_needed, 2);
  assert.deepEqual(result.failure_badges, ['OVERSOLD_SKU', 'EXCEEDED_STEAMER_CAPACITY', 'IMPOSSIBLE_TIMELINE']);
});

test('message validation rejects empty and oversized input', () => {
  assert.match(validateMessage('   '), /enter an order/i);
  assert.match(validateMessage('x'.repeat(4001)), /4,000/);
  assert.equal(validateMessage('2 mini cheese'), null);
});

test('confirming an order mutates inventory, queue, revenue, and margin; reset restores everything', () => {
  const kitchen = createKitchen();
  const plan = sampleDecision({ state_revision: kitchen.snapshot().revision });
  const result = kitchen.confirm(plan);
  assert.equal(result.ticket_id, 'BKO-0001');
  assert.equal(result.state.inventory.find((item) => item.sku === 'CHOCOLATE_REGULAR').stock, 0);
  assert.equal(result.state.inventory.find((item) => item.sku === 'CHEESE_REGULAR').stock, 9);
  assert.equal(result.state.totals.revenue_idr, 58000);
  assert.equal(result.state.totals.cogs_idr, 31400);
  assert.equal(result.state.totals.gross_profit_idr, 26600);
  assert.equal(result.state.totals.gross_margin_pct, 45.86);
  assert.equal(result.state.batches.length, 1);
  assert.equal(result.state.tickets.length, 1);
  kitchen.reset();
  const reset = kitchen.snapshot();
  assert.equal(reset.inventory.find((item) => item.sku === 'CHOCOLATE_REGULAR').stock, 5);
  assert.equal(reset.totals.revenue_idr, 0);
  assert.equal(reset.tickets.length, 0);
  assert.equal(reset.batches.length, 0);
});

test('canonical steamer capacity and confirmed ticket QRIS/reply fields are exposed', () => {
  assert.equal(STEAMER_CAPACITY, 20);
  const kitchen = createKitchen();
  const result = kitchen.confirm(sampleDecision({ state_revision: kitchen.snapshot().revision }));
  const ticket = result.state.tickets[0];
  assert.equal(ticket.qris_payment_total_idr, 58000);
  assert.equal(ticket.customer_reply_en, 'Your order is ready to confirm.');
  assert.equal(ticket.customer_reply_id, 'Pesanan Anda siap dikonfirmasi.');
});

test('kitchen rejects overselling, escalation, and stale previews', () => {
  const kitchen = createKitchen();
  assert.throws(() => kitchen.confirm(sampleDecision({ resolved_items: [{ sku: 'CHOCOLATE_REGULAR', qty: 6 }] })), /Insufficient stock/);
  assert.throws(() => kitchen.confirm(sampleDecision({ decision: 'ESCALATE' })), /Escalated/);
  assert.throws(() => kitchen.confirm(sampleDecision({ state_revision: -1 })), /changed after this preview/);
});

test('process-order endpoint returns baseline plus strict AI JSON and applies only by preview id', async () => {
  await withServer(async (base) => {
    const response = await post(base, '/api/process-order', { message: CASE_ONE });
    assert.equal(response.status, 200);
    assert.equal(response.payload.decision.decision, 'SUBSTITUTE_AND_CONFIRM');
    assert.equal(response.payload.baseline.failure_badges.includes('OVERSOLD_SKU'), true);
    assert.equal(response.payload.decision.subtotal_idr, 58000);
    assert.equal(response.payload.preview_id.length > 0, true);

    const before = await (await fetch(`${base}/api/state`)).json();
    assert.equal(before.tickets.length, 0);
    const confirmed = await post(base, '/api/confirm-order', { preview_id: response.payload.preview_id });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.payload.ticket_id, 'BKO-0001');
    assert.equal(confirmed.payload.state.totals.revenue_idr, 58000);
    const duplicate = await post(base, '/api/confirm-order', { preview_id: response.payload.preview_id });
    assert.equal(duplicate.status, 404);
  }, { stepfun: fakeStepFun() });
});

test('empty input and simulated API errors are graceful, state-safe, and retryable', async () => {
  await withServer(async (base) => {
    const empty = await post(base, '/api/process-order', { message: '   ' });
    assert.equal(empty.status, 400);
    assert.equal(empty.payload.error.code, 'VALIDATION_ERROR');

    const simulated = await post(base, '/api/process-order', { message: CASE_ONE, simulateError: true });
    assert.equal(simulated.status, 502);
    assert.equal(simulated.payload.error.code, 'SIMULATED_API_ERROR');
    assert.equal(simulated.payload.baseline.subtotal_idr, 58000);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.tickets.length, 0);
    assert.equal(state.totals.revenue_idr, 0);

    const retry = await post(base, '/api/process-order', { message: CASE_ONE });
    assert.equal(retry.status, 200);
    assert.equal(retry.payload.decision.decision, 'SUBSTITUTE_AND_CONFIRM');
  }, { stepfun: fakeStepFun() });
});

test('ops-advisor makes a second structured call and reset clears the kitchen', async () => {
  await withServer(async (base) => {
    const advice = await post(base, '/api/ops-advisor', {});
    assert.equal(advice.status, 200);
    assert.equal(advice.payload.advice.batching_priority[0].ticket_id, 'BKO-0001');
    assert.equal(advice.payload.advice.restock_alerts[0].sku, 'CHOCOLATE_REGULAR');

    const processed = await post(base, '/api/process-order', { message: CASE_ONE });
    await post(base, '/api/confirm-order', { preview_id: processed.payload.preview_id });
    const reset = await post(base, '/api/reset', {});
    assert.equal(reset.status, 200);
    assert.equal(reset.payload.state.tickets.length, 0);
    assert.equal(reset.payload.state.totals.revenue_idr, 0);
  }, { stepfun: fakeStepFun() });
});

test('Step 5 adapter parses JSON, recomputes totals, and keeps Authorization server-side', async () => {
  const raw = {
    decision: 'SPLIT_BATCH',
    resolved_items: [{ sku: 'CHEESE_REGULAR', qty: 12 }, { sku: 'CHOCOLATE_MINI', qty: 20 }],
    substitutions: [],
    subtotal_idr: 1,
    cogs_idr: 1,
    gross_margin_pct: 1,
    total_steamer_slots: 1,
    batches_needed: 1,
    est_ready_minutes: 1,
    within_budget: true,
    customer_reply_en: 'Confirmed in two batches.',
    customer_reply_id: 'Dikonfirmasi dalam dua batch.',
    reasoning: 'Stock fits, but 22 slots require two batches.'
  };
  let requestSeen;
  const client = createStepFunClient({ STEPFUN_API_KEY: 'test-secret', STEPFUN_BASE_URL: 'https://example.test/v1', STEPFUN_MODEL: 'step-5' }, async (url, options) => {
    requestSeen = { url: String(url), options };
    return new Response(JSON.stringify({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(raw)}\n\`\`\`` } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const context = createKitchen().context();
  const result = await client.processOrder(CASE_TWO, context);
  assert.equal(String(requestSeen.url), 'https://example.test/v1/chat/completions');
  assert.equal(requestSeen.options.headers.Authorization, 'Bearer test-secret');
  assert.equal(result.subtotal_idr, 92000);
  assert.equal(result.cogs_idr, 49800);
  assert.equal(result.total_steamer_slots, 22);
  assert.equal(result.batches_needed, 2);
  assert.equal(result.est_ready_minutes, 50);
  assert.equal(result.within_budget, true);
});

test('Step 5 adapter rejects malformed JSON, unknown SKUs, and stock conflicts', async () => {
  assert.throws(() => parseJsonContent('not json'), StepFunError);
  const context = createKitchen().context();
  const malformedClient = createStepFunClient({ STEPFUN_API_KEY: 'test', STEPFUN_BASE_URL: 'https://example.test/v1' }, async () => new Response(JSON.stringify({ choices: [{ message: { content: '{bad' } }] }), { status: 200 }));
  await assert.rejects(() => malformedClient.processOrder(CASE_ONE, context), /valid JSON/);

  const unknown = { ...sampleDecision(), resolved_items: [{ sku: 'UNKNOWN', qty: 1 }] };
  const unknownClient = createStepFunClient({ STEPFUN_API_KEY: 'test', STEPFUN_BASE_URL: 'https://example.test/v1' }, async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(unknown) } }] }), { status: 200 }));
  await assert.rejects(() => unknownClient.processOrder(CASE_ONE, context), /unknown SKU/);

  const oversold = { ...sampleDecision(), resolved_items: [{ sku: 'CHOCOLATE_REGULAR', qty: 6 }] };
  const oversoldClient = createStepFunClient({ STEPFUN_API_KEY: 'test', STEPFUN_BASE_URL: 'https://example.test/v1' }, async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(oversold) } }] }), { status: 200 }));
  await assert.rejects(() => oversoldClient.processOrder(CASE_ONE, context), /more Chocolate Regular than available stock/);
});

test('missing key fails safely and config never exposes credentials', async () => {
  const client = createStepFunClient({ STEPFUN_API_KEY: '', STEPFUN_BASE_URL: 'https://example.test/v1' });
  await assert.rejects(() => client.processOrder(CASE_ONE, createKitchen().context()), /not configured/);
  await withServer(async (base) => {
    const configResponse = await fetch(`${base}/api/config`);
    const config = await configResponse.json();
    assert.equal(config.stepfun_configured, true);
    assert.equal(Object.hasOwn(config, 'STEPFUN_API_KEY'), false);
    assert.equal(JSON.stringify(config).includes('test-secret'), false);
    const appSource = await (await fetch(`${base}/app.js`)).text();
    assert.equal(appSource.includes('STEPFUN_API_KEY'), false);
    assert.equal(appSource.includes('Copy WhatsApp Reply'), true);
    assert.equal(appSource.includes('QRIS Payment Total (IDR)'), true);
    const malformed = await fetch(`${base}/api/process-order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    assert.equal(malformed.status, 400);
  }, { stepfun: fakeStepFun() });
});

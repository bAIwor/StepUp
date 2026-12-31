'use strict';

const $ = (selector, root = document) => root.querySelector(selector);

const elements = {
  form: $('#order-form'),
  message: $('#order-message'),
  orderError: $('#order-error'),
  processButton: $('#process-button'),
  processLabel: $('#process-button-label'),
  simulateError: $('#simulate-error'),
  errorBanner: $('#error-banner'),
  errorMessage: $('#error-message'),
  successBanner: $('#success-banner'),
  baselineEmpty: $('#baseline-empty'),
  baselineResult: $('#baseline-result'),
  aiEmpty: $('#ai-empty'),
  aiResult: $('#ai-result'),
  aiActions: $('#ai-actions'),
  decisionBadge: $('#decision-badge'),
  confirmButton: $('#confirm-button'),
  resetButton: $('#reset-button'),
  inventoryBody: $('#inventory-body'),
  statsGrid: $('#stats-grid'),
  ticketQueue: $('#ticket-queue'),
  queueCount: $('#queue-count'),
  advisorButton: $('#advisor-button'),
  advisorEmpty: $('#advisor-empty'),
  advisorResult: $('#advisor-result'),
  connectionPill: $('#connection-pill'),
  connectionLabel: $('#connection-label')
};

let kitchenState = null;
let activePreviewId = null;
let busy = false;

const presets = {
  case1: 'Hi! Order 8 regular chocolate bakpao and 12 mini mung bean for 5pm pickup. If chocolate runs short, swap the missing ones to cheese. Max budget Rp 50,000 please!',
  case2: 'Need 25 regular cheese and 20 mini chocolate for an office meeting in 30 minutes, budget Rp 140,000.',
  impossible: '1000 bakpao in 2 minutes for Rp 5,000',
  empty: ''
};

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatIDR(value) {
  return `Rp ${Number(value || 0).toLocaleString('id-ID')}`;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 1 });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Server returned an unreadable response.');
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `Request failed (HTTP ${response.status}).`);
    error.payload = payload;
    error.status = response.status;
    throw error;
  }
  return payload;
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorBanner.hidden = false;
}

function clearError() {
  elements.errorBanner.hidden = true;
  elements.errorMessage.textContent = '';
}

function showSuccess(message) {
  elements.successBanner.textContent = message;
  elements.successBanner.hidden = false;
  window.setTimeout(() => { elements.successBanner.hidden = true; }, 5000);
}

function setBusy(value, label) {
  busy = value;
  elements.processButton.disabled = value;
  elements.confirmButton.disabled = value;
  elements.advisorButton.disabled = value;
  elements.resetButton.disabled = value;
  elements.processLabel.textContent = label || 'Process with Step 5';
  elements.aiResult.setAttribute('aria-busy', String(value));
}

function clearOrderError() {
  elements.orderError.hidden = true;
  elements.orderError.textContent = '';
  elements.message.removeAttribute('aria-invalid');
}

function renderStats(state) {
  const cards = [
    ['Revenue', formatIDR(state.totals.revenue_idr), `${state.tickets.length} confirmed tickets`],
    ['Gross profit', formatIDR(state.totals.gross_profit_idr), `COGS ${formatIDR(state.totals.cogs_idr)}`],
    ['Gross margin', `${formatNumber(state.totals.gross_margin_pct)}%`, 'Revenue-weighted daily margin'],
    ['Steamer queue', `${state.kitchen.queued_batches} batches`, `${formatNumber(state.kitchen.free_slots_in_current_batch)} free slots in current batch`]
  ];
  elements.statsGrid.replaceChildren(...cards.map(([label, value, note]) => {
    const card = node('article', 'stat-card');
    card.append(node('span', '', label), node('strong', '', value), node('small', '', note));
    return card;
  }));
}

function renderInventory(state) {
  elements.inventoryBody.replaceChildren(...state.inventory.map((item) => {
    const row = node('tr');
    const name = node('th', 'item-name');
    name.scope = 'row';
    name.append(node('span', '', `${item.flavor} · ${item.size}`), node('small', '', item.sku));
    const stockCell = node('td');
    const stockLine = node('div', 'stock-line');
    const track = node('span', 'stock-track');
    const fill = node('span', `stock-fill${item.low_stock ? ' low' : ''}`);
    fill.style.setProperty('--stock-ratio', `${Math.max(0, Math.min(100, (item.stock / item.initial_stock) * 100))}%`);
    track.append(fill);
    stockLine.append(track, node('strong', '', String(item.stock)));
    stockCell.append(stockLine);
    const status = node('td', `stock-status ${item.low_stock ? 'low' : 'ok'}`, item.stock === 0 ? 'Out of stock' : item.low_stock ? 'Low stock' : 'Available');
    row.append(name, node('td', '', formatIDR(item.price_idr)), stockCell, status);
    return row;
  }));
}

function renderQueue(state) {
  elements.queueCount.textContent = `${state.tickets.length} ticket${state.tickets.length === 1 ? '' : 's'}`;
  if (state.tickets.length === 0) {
    elements.ticketQueue.replaceChildren(node('p', 'muted', 'No confirmed tickets yet.'));
    return;
  }
  elements.ticketQueue.replaceChildren(...state.tickets.map((ticket) => {
    const card = node('article', 'ticket-card');
    const top = node('div', 'ticket-top');
    top.append(node('strong', '', ticket.id), node('span', '', ticket.decision.replaceAll('_', ' ')));
    const list = node('ul', 'ticket-items');
    ticket.items.forEach((item) => list.append(node('li', '', `${item.qty} × ${item.flavor} ${item.size}`)));
    const meta = node('div', 'ticket-meta');
    [
      formatIDR(ticket.subtotal_idr),
      `${formatNumber(ticket.total_steamer_slots)} slots`,
      `${ticket.batches_needed} batch${ticket.batches_needed === 1 ? '' : 'es'}`,
      `${ticket.est_ready_minutes} min`
    ].forEach((label) => meta.append(node('span', '', label)));
    meta.append(node('span', 'qris-badge', `QRIS Payment Total (IDR): ${formatIDR(ticket.qris_payment_total_idr)}`));
    card.append(top, list, meta);
    return card;
  }));
}

function renderState(state) {
  kitchenState = state;
  renderStats(state);
  renderInventory(state);
  renderQueue(state);
}

function metricRow(entries) {
  const row = node('div', 'metric-row');
  entries.forEach(([label, value]) => {
    const metric = node('div', 'metric');
    metric.append(node('span', '', label), node('strong', '', value));
    row.append(metric);
  });
  return row;
}

function itemsTable(items) {
  const wrapper = node('div', 'table-wrapper');
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', 'Resolved order items');
  const table = node('table');
  const caption = node('caption', 'visually-hidden', 'Resolved order items');
  const head = node('thead');
  const headRow = node('tr');
  ['Item', 'Qty', 'Unit price', 'Slots'].forEach((label) => {
    const th = node('th', '', label);
    th.scope = 'col';
    headRow.append(th);
  });
  head.append(headRow);
  const body = node('tbody');
  items.forEach((item) => {
    const row = node('tr');
    const name = node('th', 'item-name');
    name.scope = 'row';
    name.append(node('span', '', `${item.flavor} · ${item.size}`), node('small', '', item.sku));
    row.append(name, node('td', '', String(item.qty)), node('td', '', formatIDR(item.unit_price_idr)), node('td', '', formatNumber(item.steamer_slots * item.qty)));
    body.append(row);
  });
  table.append(caption, head, body);
  wrapper.append(table);
  return wrapper;
}

const copyTimers = new WeakMap();
let lastCopyMessage = '';

function reportCopy(button, ok) {
  const feedback = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let message = ok ? 'Copied' : 'Copy failed';
  if (message === lastCopyMessage) message += '\u00A0';
  lastCopyMessage = message;
  feedback.textContent = '';
  requestAnimationFrame(() => { feedback.textContent = message; });
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  copyTimers.set(button, window.setTimeout(() => {
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    feedback.textContent = '';
  }, 2000));
}

async function copyReply(button, target) {
  const text = target.innerText.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    reportCopy(button, true);
  } catch {
    reportCopy(button, false);
  }
}

function replyBlock(label, text, id, language) {
  const reply = node('div', 'reply');
  const header = node('div', 'reply-header');
  const copyControl = node('div', 'copy-control');
  const button = node('button', 'button button-secondary copy-button', 'Copy WhatsApp Reply');
  button.type = 'button';
  button.setAttribute('command', '--copy');
  button.setAttribute('commandfor', id);
  button.setAttribute('aria-label', `Copy WhatsApp Reply (${language})`);
  const feedback = node('span', 'copy-feedback');
  feedback.setAttribute('role', 'status');
  copyControl.append(button, feedback);
  header.append(node('span', 'reply-label', label), copyControl);
  const replyText = node('p', 'reply-text', text);
  replyText.id = id;
  reply.append(header, replyText);
  return reply;
}

if ('CommandEvent' in window) {
  document.addEventListener('command', (event) => {
    if (event.command === '--copy') copyReply(event.source, event.target);
  }, true);
} else {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest?.('button[command="--copy"]');
    if (!button) return;
    const target = document.getElementById(button.getAttribute('commandfor'));
    if (target) copyReply(button, target);
  });
}

function renderBaseline(result) {
  elements.baselineEmpty.hidden = true;
  elements.baselineResult.hidden = false;
  const body = node('div', 'result-body');
  body.append(metricRow([
    ['Subtotal', formatIDR(result.subtotal_idr)],
    ['Steamer slots', formatNumber(result.total_steamer_slots)],
    ['Batches', String(result.batches_needed)]
  ]));

  const badges = node('ul', 'failure-list');
  badges.setAttribute('aria-label', 'Baseline failure badges');
  if (result.failure_badges.length === 0) badges.append(node('li', 'failure-badge safe-badge', 'NO_FAILURES_DETECTED'));
  else result.failure_badges.forEach((badge) => badges.append(node('li', 'failure-badge', badge)));
  body.append(badges);
  if (result.resolved_items.length > 0) body.append(itemsTable(result.resolved_items));
  const reasoning = node('div', 'reasoning');
  reasoning.append(node('strong', '', 'What the baseline did'), document.createTextNode(result.reasoning));
  body.append(reasoning);
  elements.baselineResult.replaceChildren(body);
}

function renderDecision(decision, previewId) {
  activePreviewId = previewId || null;
  elements.aiEmpty.hidden = true;
  elements.aiResult.hidden = false;
  elements.decisionBadge.textContent = decision.decision.replaceAll('_', ' ');
  elements.decisionBadge.dataset.decision = decision.decision;

  const body = node('div', 'result-body');
  body.append(metricRow([
    ['Subtotal', formatIDR(decision.subtotal_idr)],
    ['Gross margin', `${formatNumber(decision.gross_margin_pct)}%`],
    ['Ready estimate', `${decision.est_ready_minutes} min`]
  ]));
  body.append(metricRow([
    ['COGS', formatIDR(decision.cogs_idr)],
    ['Steamer slots', formatNumber(decision.total_steamer_slots)],
    ['Batches', String(decision.batches_needed)]
  ]));

  if (decision.within_budget === false) {
    body.append(node('p', 'warning-note', `This proposal exceeds the customer budget of ${formatIDR(decision.budget_idr)}. Confirm only after the customer approves the revised total.`));
  }
  if (decision.substitutions.length > 0) {
    const list = node('ul', 'substitution-list');
    list.setAttribute('aria-label', 'Conditional substitutions');
    decision.substitutions.forEach((swap) => list.append(node('li', '', `${swap.qty} × ${swap.from_sku} → ${swap.to_sku}: ${swap.reason}`)));
    body.append(list);
  }
  if (decision.resolved_items.length > 0) body.append(itemsTable(decision.resolved_items));

  const reasoning = node('div', 'reasoning');
  reasoning.append(node('strong', '', 'Step 5 reasoning'), document.createTextNode(decision.reasoning || 'No reasoning returned.'));
  body.append(reasoning);
  if (decision.customer_reply_id) {
    body.append(replyBlock('Customer reply · Indonesian', decision.customer_reply_id, 'customer-reply-id', 'Indonesian'));
  }
  if (decision.customer_reply_en) {
    body.append(replyBlock('Customer reply · English', decision.customer_reply_en, 'customer-reply-en', 'English'));
  }

  elements.aiResult.replaceChildren(body);
  const canApply = decision.decision !== 'ESCALATE' && Boolean(previewId);
  elements.aiActions.hidden = !canApply;
  elements.confirmButton.disabled = !canApply || busy;
  elements.confirmButton.textContent = 'Confirm & apply to kitchen';
}

function clearResults() {
  activePreviewId = null;
  elements.baselineEmpty.hidden = false;
  elements.baselineResult.hidden = true;
  elements.baselineResult.replaceChildren();
  elements.aiEmpty.hidden = false;
  elements.aiResult.hidden = true;
  elements.aiResult.replaceChildren();
  elements.aiActions.hidden = true;
  elements.decisionBadge.textContent = 'Awaiting order';
  elements.decisionBadge.dataset.decision = '';
}

function renderAdvice(advice) {
  elements.advisorEmpty.hidden = true;
  elements.advisorResult.hidden = false;
  const grid = node('div', 'advisor-grid');

  const batching = node('article', 'advice-card');
  batching.append(node('h3', '', 'Batching priority'));
  const batchList = node('ul');
  if (advice.batching_priority.length === 0) batchList.append(node('li', '', 'No queued tickets need batching yet.'));
  else advice.batching_priority.forEach((entry) => batchList.append(node('li', '', `${entry.ticket_id || 'Queue'} · batch ${entry.batch_number}: ${entry.reason}`)));
  batching.append(batchList);

  const restock = node('article', 'advice-card');
  restock.append(node('h3', '', 'Restock alerts'));
  const restockList = node('ul');
  if (advice.restock_alerts.length === 0) restockList.append(node('li', '', 'No urgent restock alerts.'));
  else advice.restock_alerts.forEach((entry) => restockList.append(node('li', '', `${entry.sku}: ${entry.current_stock} left; restock ${entry.suggested_restock}. ${entry.reason}`)));
  restock.append(restockList);

  const upsell = node('article', 'advice-card upsell-card');
  upsell.append(node('h3', '', advice.upsell_suggestion.title_id || advice.upsell_suggestion.title_en || 'Profit bundle'));
  upsell.append(node('p', '', advice.upsell_suggestion.description_id || advice.upsell_suggestion.description_en));
  upsell.append(node('p', 'gain', `Estimated margin gain: ${formatIDR(advice.upsell_suggestion.estimated_margin_gain_idr)}`));

  grid.append(batching, restock, upsell);
  const summary = node('div', 'advisor-summary');
  summary.append(node('strong', '', 'Ringkasan: '), document.createTextNode(advice.summary_id || advice.summary_en || 'No summary returned.'));
  elements.advisorResult.replaceChildren(grid, summary);
}

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError();
  clearOrderError();
  const message = elements.message.value.trim();
  if (!message) {
    elements.orderError.textContent = 'Please enter an order message before processing.';
    elements.orderError.hidden = false;
    elements.message.setAttribute('aria-invalid', 'true');
    elements.message.focus();
    return;
  }

  clearResults();
  setBusy(true, 'Step 5 is deciding…');
  $('p', elements.aiEmpty).textContent = 'Checking live stock, budget, substitutions, and steamer capacity…';
  try {
    const result = await api('/api/process-order', {
      method: 'POST',
      body: JSON.stringify({ message, simulateError: elements.simulateError.checked })
    });
    renderBaseline(result.baseline);
    renderDecision(result.decision, result.preview_id);
    if (result.kitchen_state) renderState(result.kitchen_state);
    showSuccess('Decision ready. Review both panels before applying.');
  } catch (error) {
    if (error.payload?.baseline) renderBaseline(error.payload.baseline);
    $('p', elements.aiEmpty).textContent = 'Step 5 could not complete this request. Fix the issue and retry.';
    showError(error.message);
  } finally {
    setBusy(false);
  }
});

elements.message.addEventListener('input', clearOrderError);
$('#dismiss-error').addEventListener('click', clearError);

document.querySelectorAll('[data-preset]').forEach((button) => {
  button.addEventListener('click', () => {
    elements.message.value = presets[button.dataset.preset];
    clearOrderError();
    clearError();
    elements.message.focus();
    if (button.dataset.preset === 'empty') {
      elements.orderError.textContent = 'This preset is intentionally empty. Submit to test friendly validation.';
      elements.orderError.hidden = false;
    }
  });
});

elements.confirmButton.addEventListener('click', async () => {
  if (!activePreviewId || busy) return;
  clearError();
  setBusy(true, 'Applying order…');
  try {
    const result = await api('/api/confirm-order', {
      method: 'POST',
      body: JSON.stringify({ preview_id: activePreviewId })
    });
    renderState(result.state);
    activePreviewId = null;
    elements.aiActions.hidden = true;
    showSuccess(`${result.ticket_id} applied. Inventory, queue, revenue, and margin updated.`);
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy(false);
  }
});

elements.resetButton.addEventListener('click', async () => {
  if (busy) return;
  clearError();
  setBusy(true, 'Resetting kitchen…');
  try {
    const result = await api('/api/reset', { method: 'POST', body: '{}' });
    renderState(result.state);
    clearResults();
    elements.advisorEmpty.hidden = false;
    elements.advisorResult.hidden = true;
    elements.advisorResult.replaceChildren();
    showSuccess('Kitchen reset to initial stock, empty queue, and zero totals.');
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy(false);
  }
});

elements.advisorButton.addEventListener('click', async () => {
  if (busy) return;
  clearError();
  setBusy(true, 'Generating ops advice…');
  elements.advisorButton.textContent = 'Step 5 is analyzing…';
  try {
    const result = await api('/api/ops-advisor', {
      method: 'POST',
      body: JSON.stringify({ simulateError: elements.simulateError.checked })
    });
    renderAdvice(result.advice);
    if (result.kitchen_state) renderState(result.kitchen_state);
    showSuccess('Ops advice generated.');
  } catch (error) {
    showError(error.message);
  } finally {
    elements.advisorButton.textContent = 'Generate ops advice';
    setBusy(false);
  }
});

if (!('switch' in HTMLInputElement.prototype)) elements.simulateError.setAttribute('role', 'switch');

async function initialize() {
  try {
    const [state, config] = await Promise.all([api('/api/state'), api('/api/config')]);
    renderState(state);
    elements.connectionPill.dataset.state = config.stepfun_configured ? 'ready' : 'missing';
    elements.connectionLabel.textContent = config.stepfun_configured ? `${config.model} ready` : 'Step 5 key missing';
  } catch (error) {
    showError(`Could not load kitchen state: ${error.message}`);
    elements.connectionPill.dataset.state = 'missing';
    elements.connectionLabel.textContent = 'Server unavailable';
  }
}

initialize();

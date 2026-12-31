'use strict';

const { SKU_MAP, STEAMER_CAPACITY, extractBudgetIdr, extractReadyMinutes } = require('./menu');
const { calculateTotals } = require('./kitchen');

const FLAVOR_PATTERN = '(chocolate|coklat|mung\\s*bean|kacang\\s*ijo|green\\s*bean|cheese|keju)';
const SIZE_PATTERN = '(regular|reguler|mini)';

function sizeKey(value) {
  return /mini/i.test(value) ? 'MINI' : 'REGULAR';
}

function flavorKey(value) {
  const normalized = value.toLowerCase().replace(/\s+/g, ' ').trim();
  if (normalized === 'chocolate' || normalized === 'coklat') return 'CHOCOLATE';
  if (['mung bean', 'kacang ijo', 'green bean'].includes(normalized)) return 'MUNG_BEAN';
  return 'CHEESE';
}

function parseBaseline(message, state) {
  const counts = new Map();
  const consumed = [];
  const quantityFirst = new RegExp(`(\\d+)\\s+${SIZE_PATTERN}\\s+(?:bakpao\\s+)?${FLAVOR_PATTERN}`, 'gi');
  const quantityLast = new RegExp(`${FLAVOR_PATTERN}\\s+${SIZE_PATTERN}\\s*(?:x|×|:|=)?\\s*(\\d+)`, 'gi');

  for (const match of message.matchAll(quantityFirst)) {
    const qty = Number(match[1]);
    const sku = `${flavorKey(match[3])}_${sizeKey(match[2])}`;
    if (SKU_MAP.has(sku)) counts.set(sku, (counts.get(sku) || 0) + qty);
    consumed.push([match.index, match.index + match[0].length]);
  }

  const remainder = [...message].map((char, index) => consumed.some(([start, end]) => index >= start && index < end) ? ' ' : char).join('');
  for (const match of remainder.matchAll(quantityLast)) {
    const qty = Number(match[2]);
    const explicitSku = `${flavorKey(match[1])}_${sizeKey(match[0])}`;
    if (SKU_MAP.has(explicitSku)) counts.set(explicitSku, (counts.get(explicitSku) || 0) + qty);
  }

  const inventory = new Map(state.inventory.map((item) => [item.sku, item.stock]));
  const resolved_items = [...counts.entries()].map(([sku, qty]) => {
    const item = SKU_MAP.get(sku);
    return {
      sku,
      flavor: item.flavor,
      size: item.size,
      qty,
      unit_price_idr: item.price_idr,
      unit_cogs_idr: item.cogs_idr,
      steamer_slots: item.steamer_slots
    };
  });
  const totals = calculateTotals(resolved_items);
  const budget = extractBudgetIdr(message);
  const readyMinutes = extractReadyMinutes(message);
  const badges = [];

  if (resolved_items.length === 0) badges.push('NO_ITEMS_FOUND');
  for (const item of resolved_items) {
    if (item.qty > (inventory.get(item.sku) || 0)) badges.push('OVERSOLD_SKU');
  }
  if (/\b(if|jika)\b.*\b(short|habis|stock|kurang)\b|\b(swap|substitut|ganti)\b/i.test(message)) {
    badges.push('IGNORED_SUBSTITUTION');
  }
  if (totals.total_steamer_slots > STEAMER_CAPACITY) badges.push('EXCEEDED_STEAMER_CAPACITY');
  if (budget !== null && totals.subtotal_idr > budget) badges.push('BUDGET_EXCEEDED');
  if (readyMinutes !== null && totals.est_ready_minutes > readyMinutes) badges.push('IMPOSSIBLE_TIMELINE');
  if (/\b1000\b|\b1000\s*bakpao/i.test(message)) badges.push('UNREALISTIC_QUANTITY');

  return {
    parser: 'deterministic-baseline',
    ...totals,
    resolved_items,
    substitutions: [],
    within_budget: budget === null ? null : totals.subtotal_idr <= budget,
    budget_idr: budget,
    requested_ready_minutes: readyMinutes,
    failure_badges: [...new Set(badges)],
    reasoning: 'Naive keyword matching only. Conditional substitutions, budget caps, stock limits, and steamer batch constraints are intentionally not enforced.'
  };
}

module.exports = { parseBaseline };

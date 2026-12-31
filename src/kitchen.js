'use strict';

const { randomUUID } = require('node:crypto');
const { MENU, SKU_MAP, STEAMER_CAPACITY, MINUTES_PER_BATCH, publicMenu } = require('./menu');

function calculateTotals(items) {
  const subtotal = items.reduce((sum, item) => sum + item.qty * item.unit_price_idr, 0);
  const cogs = items.reduce((sum, item) => sum + item.qty * item.unit_cogs_idr, 0);
  const slots = items.reduce((sum, item) => sum + item.qty * item.steamer_slots, 0);
  const batches = slots === 0 ? 0 : Math.ceil(slots / STEAMER_CAPACITY);
  return {
    subtotal_idr: subtotal,
    cogs_idr: cogs,
    gross_profit_idr: subtotal - cogs,
    gross_margin_pct: subtotal === 0 ? 0 : Number((((subtotal - cogs) / subtotal) * 100).toFixed(2)),
    total_steamer_slots: slots,
    batches_needed: batches,
    est_ready_minutes: batches * MINUTES_PER_BATCH
  };
}

function createKitchen() {
  let inventory = {};
  let tickets = [];
  let batches = [];
  let totals = { revenue_idr: 0, cogs_idr: 0, gross_profit_idr: 0, gross_margin_pct: 0 };
  let revision = 0;
  let ticketCounter = 0;
  let batchCounter = 0;

  function reset() {
    inventory = Object.fromEntries(MENU.map((item) => [item.sku, item.initial_stock]));
    tickets = [];
    batches = [];
    totals = { revenue_idr: 0, cogs_idr: 0, gross_profit_idr: 0, gross_margin_pct: 0 };
    revision += 1;
    ticketCounter = 0;
    batchCounter = 0;
  }

  function snapshot() {
    const usedSlots = batches.reduce((sum, batch) => sum + batch.slots_used, 0);
    return {
      inventory: Object.entries(inventory).map(([sku, stock]) => {
        const item = SKU_MAP.get(sku);
        return { ...item, stock, low_stock: stock <= Math.max(2, Math.ceil(item.initial_stock * 0.25)) };
      }),
      menu: publicMenu(),
      tickets: structuredClone(tickets),
      batches: structuredClone(batches),
      totals: { ...totals },
      kitchen: {
        steamer_capacity_slots: STEAMER_CAPACITY,
        minutes_per_batch: MINUTES_PER_BATCH,
        queued_batches: batches.length,
        used_slots: usedSlots,
        free_slots_in_current_batch: batches.length === 0 ? STEAMER_CAPACITY : STEAMER_CAPACITY - (usedSlots % STEAMER_CAPACITY || STEAMER_CAPACITY)
      },
      revision
    };
  }

  function context() {
    const state = snapshot();
    return {
      inventory: state.inventory.map(({ sku, flavor, size, stock }) => ({ sku, flavor, size, stock })),
      menu: MENU.map(({ sku, flavor, size, price_idr, cogs_idr, steamer_slots }) => ({ sku, flavor, size, price_idr, cogs_idr, steamer_slots })),
      steamer_capacity_slots: STEAMER_CAPACITY,
      minutes_per_batch: MINUTES_PER_BATCH,
      totals: state.totals,
      ticket_queue: state.tickets
    };
  }

  function validatePlan(plan) {
    if (!plan || !Array.isArray(plan.resolved_items)) throw new Error('Plan has no resolved items.');
    if (plan.resolved_items.length === 0 && plan.decision !== 'ESCALATE') throw new Error('A non-escalated order needs items.');
    const seen = new Set();
    for (const raw of plan.resolved_items) {
      const item = SKU_MAP.get(raw.sku);
      if (!item) throw new Error(`Unknown SKU: ${raw.sku}`);
      if (!Number.isInteger(raw.qty) || raw.qty <= 0) throw new Error(`Invalid quantity for ${raw.sku}.`);
      if (seen.has(raw.sku)) throw new Error(`Duplicate SKU: ${raw.sku}`);
      if (raw.qty > inventory[raw.sku]) throw new Error(`Insufficient stock for ${item.flavor} ${item.size}.`);
      seen.add(raw.sku);
    }
  }

  function confirm(plan) {
    validatePlan(plan);
    if (plan.decision === 'ESCALATE') throw new Error('Escalated orders cannot be applied to the kitchen.');
    if (plan.state_revision !== undefined && plan.state_revision !== revision) throw new Error('Kitchen changed after this preview. Process the order again.');

    const items = plan.resolved_items.map((raw) => {
      const item = SKU_MAP.get(raw.sku);
      return {
        sku: item.sku,
        flavor: item.flavor,
        flavor_id: item.flavor_id,
        size: item.size,
        qty: raw.qty,
        unit_price_idr: item.price_idr,
        unit_cogs_idr: item.cogs_idr,
        price_idr: item.price_idr,
        cogs_idr: item.cogs_idr,
        steamer_slots: item.steamer_slots
      };
    });
    const orderTotals = calculateTotals(items);
    for (const item of items) inventory[item.sku] -= item.qty;

    ticketCounter += 1;
    const ticketId = `BKO-${String(ticketCounter).padStart(4, '0')}`;
    let remainingSlots = orderTotals.total_steamer_slots;
    let batchIndex = 0;
    while (remainingSlots > 0) {
      batchCounter += 1;
      const slotsUsed = Math.min(STEAMER_CAPACITY, remainingSlots);
      batches.push({
        id: `BATCH-${String(batchCounter).padStart(3, '0')}`,
        ticket_id: ticketId,
        sequence: batches.length + 1,
        slots_used: slotsUsed,
        ready_in_minutes: (batchIndex + 1) * MINUTES_PER_BATCH
      });
      remainingSlots -= slotsUsed;
      batchIndex += 1;
    }

    tickets.push({
      id: ticketId,
      created_at: new Date().toISOString(),
      decision: plan.decision,
      items,
      substitutions: structuredClone(plan.substitutions || []),
      ...orderTotals,
      customer_reply_en: plan.customer_reply_en,
      customer_reply_id: plan.customer_reply_id,
      qris_payment_total_idr: orderTotals.subtotal_idr
    });
    totals.revenue_idr += orderTotals.subtotal_idr;
    totals.cogs_idr += orderTotals.cogs_idr;
    totals.gross_profit_idr += orderTotals.gross_profit_idr;
    totals.gross_margin_pct = totals.revenue_idr === 0 ? 0 : Number(((totals.gross_profit_idr / totals.revenue_idr) * 100).toFixed(2));
    revision += 1;
    return { ticket_id: ticketId, state: snapshot() };
  }

  reset();
  return { reset, snapshot, context, confirm, validatePlan, calculateTotals, makePreviewId: () => randomUUID() };
}

module.exports = { createKitchen, calculateTotals };

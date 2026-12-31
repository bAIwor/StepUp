'use strict';

const STEAMER_CAPACITY = 20;
const MINUTES_PER_BATCH = 25;

const MENU = [
  { sku: 'CHOCOLATE_REGULAR', flavor: 'Chocolate', flavor_id: 'Coklat', size: 'Regular', price_idr: 3500, cogs_idr: 1900, steamer_slots: 1, initial_stock: 5 },
  { sku: 'CHOCOLATE_MINI', flavor: 'Chocolate', flavor_id: 'Coklat', size: 'Mini', price_idr: 2500, cogs_idr: 1350, steamer_slots: 0.5, initial_stock: 24 },
  { sku: 'MUNG_BEAN_REGULAR', flavor: 'Mung Bean', flavor_id: 'Kacang Ijo', size: 'Regular', price_idr: 3500, cogs_idr: 1900, steamer_slots: 1, initial_stock: 15 },
  { sku: 'MUNG_BEAN_MINI', flavor: 'Mung Bean', flavor_id: 'Kacang Ijo', size: 'Mini', price_idr: 2500, cogs_idr: 1350, steamer_slots: 0.5, initial_stock: 20 },
  { sku: 'CHEESE_REGULAR', flavor: 'Cheese', flavor_id: 'Keju', size: 'Regular', price_idr: 3500, cogs_idr: 1900, steamer_slots: 1, initial_stock: 12 },
  { sku: 'CHEESE_MINI', flavor: 'Cheese', flavor_id: 'Keju', size: 'Mini', price_idr: 2500, cogs_idr: 1350, steamer_slots: 0.5, initial_stock: 18 }
];

const SKU_MAP = new Map(MENU.map((item) => [item.sku, item]));

function publicMenu() {
  return MENU.map((item) => ({ ...item }));
}

function extractBudgetIdr(message) {
  const compact = message.replace(/,/g, '');
  const patterns = [
    /(?:max(?:imum)?|budget|maks(?:imal)?|batas)\s*(?:nya\s*)?(?:rp\.?|idr)?\s*(\d{4,12})/i,
    /(?:rp\.?|idr)\s*(\d{4,12})\s*(?:max|maks(?:imal)?)?/i
  ];
  for (const pattern of patterns) {
    const match = compact.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

function extractReadyMinutes(message) {
  const normalized = message.toLowerCase();
  const patterns = [
    /(?:in|dalam|within)\s+(\d{1,3})\s*(?:min|minutes|menit)/i,
    /(\d{1,3})\s*(?:min|minutes|menit)\s+(?:pickup|ready|jadi)/i
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

module.exports = {
  STEAMER_CAPACITY,
  MINUTES_PER_BATCH,
  MENU,
  SKU_MAP,
  publicMenu,
  extractBudgetIdr,
  extractReadyMinutes
};

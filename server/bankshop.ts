// Bank (9 tabs, noted withdraw) and shops (stock, restock, dynamic pricing).
import type { ItemStack } from '../shared/types.js';
import { BANK_TABS } from '../shared/constants.js';
import {
  GameState, Player, msg, send, sendInv, giveItem, invCount, freeSlots,
} from './state.js';

// ---------------- Bank ----------------
export function openBankFor(g: GameState, p: Player): void {
  p.modalBank = true;
  sendBank(g, p);
}

export function sendBank(g: GameState, p: Player): void {
  send(p, {
    t: 'bank',
    open: true,
    tabs: p.bank.map((items, i) => ({ name: i === 0 ? 'Main' : `Tab ${i}`, items })),
    activeTab: p.bankTab,
  });
}

export function closeBank(g: GameState, p: Player): void {
  p.modalBank = false;
  send(p, { t: 'bank', open: false, tabs: [], activeTab: 0 });
}

function bankAdd(p: Player, id: string, qty: number, tab: number): void {
  const items = p.bank[tab];
  const def = id; // stackable check done by caller via noted handling
  const existing = items.findIndex((s) => s && s.id === id);
  if (existing >= 0) { items[existing]!.qty += qty; return; }
  const free = items.findIndex((s) => !s);
  if (free >= 0) { items[free] = { id, qty }; return; }
  items.push({ id, qty });
}

export function bankDeposit(g: GameState, p: Player, invSlot: number, amt: number): void {
  const st = p.inventory[invSlot];
  if (!st) return;
  // noted items convert back to the real item when banked
  const def = g.data.items[st.id];
  const realId = def?.notedFrom ?? st.id;
  const count = Math.min(amt >= 65535 ? st.qty : amt, st.qty);
  bankAdd(p, realId, count, p.bankTab);
  st.qty -= count;
  if (st.qty <= 0) p.inventory[invSlot] = null;
  sendInv(p);
  sendBank(g, p);
}

export function bankWithdraw(g: GameState, p: Player, slot: number, amt: number, noted: boolean): void {
  const items = p.bank[p.bankTab];
  const st = items[slot];
  if (!st) return;
  const def = g.data.items[st.id];
  if (!def) return;
  const count = Math.min(amt >= 65535 ? st.qty : amt, st.qty);
  const asNoted = noted && !def.stackable;
  const giveId = asNoted ? `${st.id}_noted` : st.id;
  const giveDef = g.data.items[giveId];
  if (!giveDef) return;
  // capacity check
  if (!giveDef.stackable && freeSlots(p) < count) {
    msg(p, 'Your inventory is full.', 'warning');
    return;
  }
  if (giveDef.stackable && invCount(p, giveId) === 0 && freeSlots(p) < 1) {
    msg(p, 'Your inventory is full.', 'warning');
    return;
  }
  const given = giveItem(g, p, giveId, count);
  st.qty -= given;
  if (st.qty <= 0) items[slot] = null;
  sendBank(g, p);
}

export function bankMoveToTab(g: GameState, p: Player, from: number, to: number): void {
  // from: slot in active tab; to: target tab index
  const items = p.bank[p.bankTab];
  const st = items[from];
  if (!st || to < 0 || to >= BANK_TABS) return;
  items[from] = null;
  bankAdd(p, st.id, st.qty, to);
  sendBank(g, p);
}

// ---------------- Shops ----------------
export function initShops(g: GameState): void {
  for (const [id, def] of Object.entries(g.data.shops)) {
    g.shops.set(id, { stock: def.stock.map((s) => ({ item: s.item, qty: s.qty, def: s.qty })) });
  }
}

export function visibleStock(g: GameState, shopId: string) {
  const st = g.shops.get(shopId)!;
  return st.stock.filter((s) => s.qty > 0 || s.def > 0);
}

export function pricesFor(g: GameState, entries: { item: string; qty: number; def: number }[]): { prices: number[]; sellPrices: number[] } {
  const prices: number[] = [];
  const sellPrices: number[] = [];
  for (const entry of entries) {
    const def = g.data.items[entry.item];
    const base = def?.value ?? 1;
    const delta = entry.def > 0 ? (entry.def - entry.qty) / entry.def : 0;
    const buyMult = Math.min(4, Math.max(0.8, 1.3 * (1 + delta * 0.8)));
    const sellMult = Math.min(0.9, Math.max(0.1, 0.5 * (1 - delta * 0.5)));
    prices.push(Math.max(1, Math.ceil(base * buyMult)));
    sellPrices.push(Math.max(0, Math.floor(base * sellMult)));
  }
  return { prices, sellPrices };
}

export function openShopFor(g: GameState, p: Player, shopId: string): void {
  const def = g.data.shops[shopId];
  const st = g.shops.get(shopId);
  if (!def || !st) return;
  p.modalShop = shopId;
  sendShop(g, p, shopId);
}

export function sendShop(g: GameState, p: Player, shopId: string): void {
  const def = g.data.shops[shopId];
  const st = g.shops.get(shopId);
  if (!def || !st) return;
  const visible = visibleStock(g, shopId);
  const { prices, sellPrices } = pricesFor(g, visible);
  const stock: (ItemStack | null)[] = visible.map((s) => ({ id: s.item, qty: s.qty }));
  send(p, { t: 'shop', open: true, shop: { id: shopId, name: def.name, stock, prices, sellPrices } });
}

export function closeShop(g: GameState, p: Player): void {
  p.modalShop = null;
  send(p, { t: 'shop', open: false });
}

export function shopBuy(g: GameState, p: Player, slot: number, amt: number): void {
  const shopId = p.modalShop;
  if (!shopId) return;
  const st = g.shops.get(shopId)!;
  const visible = visibleStock(g, shopId);
  const entry = visible[slot];
  if (!entry) return;
  const { prices } = pricesFor(g, visible);
  const unit = prices[slot];
  let count = Math.min(amt >= 65535 ? entry.qty : amt, entry.qty);
  if (count <= 0) { msg(p, 'The shop is out of stock.', 'warning'); return; }
  const def = g.data.items[entry.item];
  // clamp by coins
  const coins = invCount(p, 'coins');
  count = Math.min(count, Math.floor(coins / unit));
  if (!def?.stackable) count = Math.min(count, freeSlots(p));
  if (count <= 0) { msg(p, coins < unit ? "You can't afford that." : 'Your inventory is full.', 'warning'); return; }
  // pay
  removeCoins(g, p, count * unit);
  entry.qty -= count;
  giveItem(g, p, entry.item, count);
  sendShop(g, p, shopId);
}

export function shopSell(g: GameState, p: Player, invSlot: number, amt: number): void {
  const shopId = p.modalShop;
  if (!shopId) return;
  const st = g.shops.get(shopId)!;
  const shopDef = g.data.shops[shopId]!;
  const itemSt = p.inventory[invSlot];
  if (!itemSt) return;
  const def = g.data.items[itemSt.id];
  if (!def || itemSt.id === 'coins') { msg(p, "You can't sell that here.", 'warning'); return; }
  const realId = def.notedFrom ?? itemSt.id;
  // shop only buys what it stocks unless buysAnything
  let entry = st.stock.find((s) => s.item === realId);
  if (!entry) {
    if (!shopDef.buysAnything) { msg(p, 'The shopkeeper is not interested in that.', 'warning'); return; }
    entry = { item: realId, qty: 0, def: 0 };
    st.stock.push(entry);
  }
  const base = g.data.items[realId]?.value ?? 1;
  let count = Math.min(amt >= 65535 ? itemSt.qty : amt, itemSt.qty);
  let paid = 0;
  for (let i = 0; i < count; i++) {
    const delta = entry.def > 0 ? (entry.def - entry.qty) / entry.def : -entry.qty * 0.05;
    const sellMult = Math.min(0.9, Math.max(0.1, 0.5 * (1 - delta * 0.5)));
    paid += Math.max(1, Math.floor(base * sellMult));
    entry.qty += 1;
    itemSt.qty -= 1;
    if (itemSt.qty <= 0) { p.inventory[invSlot] = null; break; }
  }
  if (itemSt.qty <= 0) p.inventory[invSlot] = null;
  if (paid > 0) giveItem(g, p, 'coins', paid);
  sendInv(p);
  sendShop(g, p, shopId);
}

function removeCoins(g: GameState, p: Player, amt: number): void {
  let need = amt;
  for (let i = 0; i < p.inventory.length && need > 0; i++) {
    const s = p.inventory[i];
    if (!s || s.id !== 'coins') continue;
    const take = Math.min(s.qty, need);
    s.qty -= take; need -= take;
    if (s.qty <= 0) p.inventory[i] = null;
  }
  sendInv(p);
}

export function shopsRestockTick(g: GameState): void {
  for (const st of g.shops.values()) {
    for (const entry of st.stock) {
      if (entry.qty < entry.def) entry.qty += 1;
      else if (entry.qty > entry.def && Math.random() < 0.3) entry.qty -= 1;
    }
  }
}

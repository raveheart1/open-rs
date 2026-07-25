// Modal panels: bank, shop, dialogue box, production (crafting), amount-X
// prompt, level-up, death flash. Rendered into #modal-layer over the frame.
import type { ItemStack } from '../../shared/types.js';
import type { Recipe } from '../../shared/data.js';
import { levelForXp, formatStack } from '../../shared/formulas.js';
import type { SkillId } from '../../shared/constants.js';
import { S, on } from '../state.js';
import { send } from '../net.js';
import { renderIcon } from '../icons.js';
import { makeTextCanvas } from '../font.js';
import { showMenu, hideMenu, type MenuEntry } from './contextmenu.js';
import { sfx } from '../audio.js';

let layer: HTMLElement;
let bankEl: HTMLElement;
let shopEl: HTMLElement;
let dlgEl: HTMLElement;
let notedMode = false;
let hooks: { fireworks?: () => void } = {};

export function initModals(h: { fireworks?: () => void } = {}): void {
  hooks = h;
  layer = document.getElementById('modal-layer')!;
  bankEl = document.createElement('div');
  shopEl = document.createElement('div');
  dlgEl = document.createElement('div');
  layer.appendChild(bankEl);
  layer.appendChild(shopEl);
  layer.appendChild(dlgEl);
  on('bank', renderBank);
  on('shop', renderShop);
  on('dlg', renderDialogue);
  on('inv', () => {
    if (S.bank) renderBank();
    if (S.shop) renderShop();
    if (prodEl) renderProduction(); // keep owned-count ticks fresh while open
  });
  on('levelup', (msg: { skill: string; level: number }) => showLevelUp(msg.skill, msg.level));
  on('death', showDeath);
  on('init', () => {
    bankEl.innerHTML = '';
    shopEl.innerHTML = '';
    dlgEl.innerHTML = '';
    notedMode = false;
    closeProduction();
  });
}

export function anyModalOpen(): boolean {
  return !!(S.bank || S.shop || S.dlg);
}

/** Esc pressed: close context menu / topmost modal. */
export function closeModals(): void {
  hideMenu();
  closePrompt();
  closeProduction();
  layer.querySelectorAll('.spell-picker').forEach((el) => el.remove());
  // production is client-local — only server modals get closeModal
  if (S.bank || S.shop || S.dlg) send({ t: 'closeModal' });
}

// ---------------- helpers ----------------
function frameRel(ev: MouseEvent): { x: number; y: number } {
  const frame = document.getElementById('frame')!;
  const r = frame.getBoundingClientRect();
  const scale = r.width / frame.clientWidth || 1; // CSS zoom aware
  return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
}

function slotEl(stack: ItemStack | null, size = 34): HTMLElement {
  const el = document.createElement('div');
  el.className = 'slot inset';
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  if (stack) {
    const def = S.itemDefs[stack.id];
    if (def) {
      const icon = renderIcon(def.icon, size - 4, `i:${stack.id}:${size}`);
      icon.className = 'slot-icon';
      el.appendChild(icon);
      el.title = def.name;
    }
    if (stack.qty > 1) {
      const q = document.createElement('span');
      q.className = 'slot-qty';
      q.textContent = formatStack(stack.qty);
      q.style.color = stack.qty >= 100000 ? '#40e040' : '#e8a020';
      el.appendChild(q);
    }
  }
  return el;
}

// ---------------- amount-X prompt ----------------
let promptEl: HTMLElement | null = null;

export function promptAmount(title: string, cb: (n: number) => void): void {
  closePrompt();
  const el = document.createElement('div');
  el.className = 'prompt stone';
  const label = document.createElement('div');
  label.className = 'prompt-title';
  label.textContent = title;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.value = '1';
  const row = document.createElement('div');
  row.className = 'prompt-row';
  const ok = document.createElement('button');
  ok.className = 'stone-btn';
  ok.textContent = 'OK';
  const cancel = document.createElement('button');
  cancel.className = 'stone-btn';
  cancel.textContent = 'Cancel';
  const confirm = () => {
    const n = Math.max(1, Math.floor(Number(input.value) || 1));
    closePrompt();
    cb(n);
  };
  ok.addEventListener('click', confirm);
  cancel.addEventListener('click', closePrompt);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') confirm();
    if (e.key === 'Escape') closePrompt();
  });
  row.appendChild(ok);
  row.appendChild(cancel);
  el.appendChild(label);
  el.appendChild(input);
  el.appendChild(row);
  layer.appendChild(el);
  promptEl = el;
  input.focus();
  input.select();
}

function closePrompt(): void {
  if (promptEl) {
    promptEl.remove();
    promptEl = null;
  }
}

// ---------------- bank ----------------
function renderBank(): void {
  bankEl.innerHTML = '';
  promptEl = null;
  const bank = S.bank;
  if (!bank || !bank.open || !S.self) return;
  closeProduction();

  const panel = document.createElement('div');
  panel.className = 'modal bank-panel stone';

  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = 'The Bank of Open RS';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.textContent = 'X';
  closeBtn.addEventListener('click', () => send({ t: 'closeModal' }));
  title.appendChild(closeBtn);
  panel.appendChild(title);

  // tabs
  const tabsRow = document.createElement('div');
  tabsRow.className = 'bank-tabs';
  for (let i = 0; i < 9; i++) {
    const b = document.createElement('button');
    b.className = 'bank-tab stone-btn' + (i === bank.activeTab ? ' active' : '');
    b.textContent = i === 0 ? 'All' : `${i}`;
    b.title = bank.tabs[i]?.name ?? `Tab ${i}`;
    b.addEventListener('click', () => send({ t: 'bankTab', tab: i }));
    tabsRow.appendChild(b);
  }
  panel.appendChild(tabsRow);

  const body = document.createElement('div');
  body.className = 'bank-body';

  // bank grid
  const bankSide = document.createElement('div');
  bankSide.className = 'bank-grid-wrap';
  const grid = document.createElement('div');
  grid.className = 'bank-grid';
  const items = bank.tabs[bank.activeTab]?.items ?? [];
  for (let i = 0; i < items.length; i++) {
    const st = items[i];
    if (!st) continue;
    const el = slotEl(st, 34);
    el.dataset.slot = `${i}`;
    el.addEventListener('click', () => {
      send({ t: 'bank', act: 'withdraw', slot: i, amt: 1, tab: bank.activeTab, noted: notedMode });
      sfx('click');
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const p = frameRel(e);
      const mk = (label: string, amt: number): MenuEntry => ({
        segs: [{ text: `Withdraw-${label} `, color: '#e8d840' }, { text: S.itemDefs[st.id]?.name ?? st.id, color: '#40c0e0' }],
        cb: () => send({ t: 'bank', act: 'withdraw', slot: i, amt, tab: bank.activeTab, noted: notedMode }),
      });
      showMenu(p.x, p.y, [
        mk('1', 1),
        mk('5', 5),
        mk('10', 10),
        { segs: [{ text: 'Withdraw-All ', color: '#e8d840' }, { text: S.itemDefs[st.id]?.name ?? st.id, color: '#40c0e0' }], cb: () => send({ t: 'bank', act: 'withdraw', slot: i, amt: st.qty, tab: bank.activeTab, noted: notedMode }) },
        { segs: [{ text: 'Withdraw-X ', color: '#e8d840' }, { text: S.itemDefs[st.id]?.name ?? st.id, color: '#40c0e0' }], cb: () => promptAmount('Withdraw how many?', (n) => send({ t: 'bank', act: 'withdraw', slot: i, amt: n, tab: bank.activeTab, noted: notedMode })) },
      ]);
    });
    grid.appendChild(el);
  }
  bankSide.appendChild(grid);

  // controls under the grid
  const controls = document.createElement('div');
  controls.className = 'bank-controls';
  const noted = document.createElement('button');
  noted.className = 'stone-btn' + (notedMode ? ' active' : '');
  noted.textContent = 'Noted';
  noted.addEventListener('click', () => {
    notedMode = !notedMode;
    renderBank();
  });
  const depAll = document.createElement('button');
  depAll.className = 'stone-btn';
  depAll.textContent = 'Deposit all';
  depAll.addEventListener('click', () => {
    if (!S.self) return;
    S.self.inventory.forEach((st, slot) => {
      if (st) send({ t: 'bank', act: 'deposit', slot, amt: st.qty });
    });
  });
  controls.appendChild(noted);
  controls.appendChild(depAll);
  bankSide.appendChild(controls);
  body.appendChild(bankSide);

  // inventory side
  const invSide = document.createElement('div');
  invSide.className = 'bank-inv';
  const invLabel = document.createElement('div');
  invLabel.className = 'bank-inv-label';
  invLabel.textContent = 'Inventory';
  invSide.appendChild(invLabel);
  const invGrid = document.createElement('div');
  invGrid.className = 'inv-grid small';
  S.self.inventory.forEach((st, i) => {
    const el = slotEl(st, 32);
    if (st) {
      el.addEventListener('click', () => {
        send({ t: 'bank', act: 'deposit', slot: i, amt: 1 });
        sfx('click');
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = frameRel(e);
        const name = S.itemDefs[st.id]?.name ?? st.id;
        const mk = (label: string, amt: number): MenuEntry => ({
          segs: [{ text: `Deposit-${label} `, color: '#e8d840' }, { text: name, color: '#40c0e0' }],
          cb: () => send({ t: 'bank', act: 'deposit', slot: i, amt }),
        });
        showMenu(p.x, p.y, [
          mk('1', 1), mk('5', 5), mk('10', 10),
          { segs: [{ text: 'Deposit-All ', color: '#e8d840' }, { text: name, color: '#40c0e0' }], cb: () => send({ t: 'bank', act: 'deposit', slot: i, amt: st.qty }) },
          { segs: [{ text: 'Deposit-X ', color: '#e8d840' }, { text: name, color: '#40c0e0' }], cb: () => promptAmount('Deposit how many?', (n) => send({ t: 'bank', act: 'deposit', slot: i, amt: n })) },
        ]);
      });
    }
    invGrid.appendChild(el);
  });
  invSide.appendChild(invGrid);
  body.appendChild(invSide);
  panel.appendChild(body);
  bankEl.appendChild(panel);
}

// ---------------- shop ----------------
function countCoins(): number {
  if (!S.self) return 0;
  let n = 0;
  for (const st of S.self.inventory) if (st && st.id === 'coins') n += st.qty;
  return n;
}

function renderShop(): void {
  shopEl.innerHTML = '';
  promptEl = null;
  const shop = S.shop;
  if (!shop || !shop.open || !S.self) return;
  closeProduction();

  const panel = document.createElement('div');
  panel.className = 'modal shop-panel stone';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = shop.name;
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.textContent = 'X';
  closeBtn.addEventListener('click', () => send({ t: 'closeModal' }));
  title.appendChild(closeBtn);
  panel.appendChild(title);

  const body = document.createElement('div');
  body.className = 'shop-body';

  // stock
  const stockWrap = document.createElement('div');
  stockWrap.className = 'shop-stock';
  shop.stock.forEach((st, i) => {
    if (!st) return;
    const price = shop.prices[i] ?? S.itemDefs[st.id]?.value ?? 0;
    const el = slotEl(st, 34);
    const afford = countCoins() >= price;
    const priceEl = document.createElement('span');
    priceEl.className = 'shop-price';
    priceEl.textContent = formatStack(price);
    priceEl.style.color = afford ? '#40e040' : '#e8a020';
    el.appendChild(priceEl);
    el.addEventListener('click', () => {
      send({ t: 'shop', act: 'buy', slot: i, amt: 1 });
      sfx('coin');
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const p = frameRel(e);
      const name = S.itemDefs[st.id]?.name ?? st.id;
      const mk = (amt: number): MenuEntry => ({
        segs: [{ text: `Buy ${amt} `, color: '#e8d840' }, { text: name, color: '#40c0e0' }],
        cb: () => send({ t: 'shop', act: 'buy', slot: i, amt }),
      });
      showMenu(p.x, p.y, [mk(1), mk(5), mk(10)]);
    });
    stockWrap.appendChild(el);
  });
  body.appendChild(stockWrap);

  // inventory (sell side)
  const invWrap = document.createElement('div');
  invWrap.className = 'shop-inv';
  const coins = document.createElement('div');
  coins.className = 'shop-coins';
  coins.textContent = `${formatStack(countCoins())} coins`;
  invWrap.appendChild(coins);
  S.self.inventory.forEach((st, i) => {
    const el = slotEl(st, 32);
    if (st) {
      const def = S.itemDefs[st.id];
      const hint = document.createElement('span');
      hint.className = 'shop-price';
      hint.textContent = formatStack(Math.max(1, Math.floor((def?.value ?? 0) * 0.5)));
      hint.style.color = '#80c0e0';
      el.appendChild(hint);
      el.addEventListener('click', () => {
        send({ t: 'shop', act: 'sell', slot: i, amt: 1 });
        sfx('coin');
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = frameRel(e);
        const name = def?.name ?? st.id;
        const mk = (amt: number): MenuEntry => ({
          segs: [{ text: `Sell ${amt} `, color: '#e8d840' }, { text: name, color: '#40c0e0' }],
          cb: () => send({ t: 'shop', act: 'sell', slot: i, amt }),
        });
        showMenu(p.x, p.y, [mk(1), mk(5), mk(10)]);
      });
    }
    invWrap.appendChild(el);
  });
  body.appendChild(invWrap);
  panel.appendChild(body);
  shopEl.appendChild(panel);
}

// ---------------- dialogue ----------------
function drawChathead(npcType?: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = 48;
  const g = c.getContext('2d')!;
  let skin = '#d8a878';
  let hair = '#3a2a18';
  if (npcType) {
    const def = S.npcDefs[npcType];
    if (def) {
      skin = def.colors.skin;
      hair = def.colors.hair ?? def.colors.torso;
    }
  } else if (S.you?.appearance) {
    skin = S.you.appearance.skin;
    hair = S.you.appearance.hair ?? '#3a2a18';
  }
  g.fillStyle = '#2a2418';
  g.fillRect(0, 0, 48, 48);
  // head
  g.fillStyle = skin;
  g.fillRect(14, 10, 20, 24);
  g.fillRect(18, 34, 12, 6); // neck
  // hair
  g.fillStyle = hair;
  g.fillRect(14, 8, 20, 6);
  g.fillRect(14, 14, 3, 8);
  g.fillRect(31, 14, 3, 8);
  // eyes
  g.fillStyle = '#ffffff';
  g.fillRect(18, 20, 5, 4);
  g.fillRect(26, 20, 5, 4);
  g.fillStyle = '#203040';
  g.fillRect(20, 21, 2, 2);
  g.fillRect(28, 21, 2, 2);
  // mouth
  g.fillStyle = '#00000055';
  g.fillRect(21, 29, 7, 2);
  return c;
}

function renderDialogue(): void {
  // keep bank/shop closed visually when dialogue opens (server owns state)
  dlgEl.innerHTML = '';
  promptEl = null;
  const view = S.dlg;
  if (!view) return;
  closeProduction();
  const box = document.createElement('div');
  box.className = 'modal dlg-box stone';
  const head = drawChathead(view.speaker === 'npc' ? npcTypeFromName(view.npcName) : undefined);
  head.className = 'dlg-head';
  box.appendChild(head);
  const right = document.createElement('div');
  right.className = 'dlg-right';
  const name = document.createElement('div');
  name.className = 'dlg-name';
  name.textContent = view.speaker === 'npc' ? (view.npcName ?? '???') : (S.self?.name ?? 'You');
  right.appendChild(name);
  const text = document.createElement('div');
  text.className = 'dlg-text';
  text.textContent = view.text;
  right.appendChild(text);
  if (view.options && view.options.length) {
    const opts = document.createElement('div');
    opts.className = 'dlg-opts';
    view.options.forEach((opt, idx) => {
      const o = document.createElement('div');
      o.className = 'dlg-opt';
      o.textContent = `${idx + 1}. ${opt}`;
      o.addEventListener('click', () => {
        send({ t: 'dlg', option: idx });
        sfx('click');
      });
      opts.appendChild(o);
    });
    right.appendChild(opts);
  } else {
    const cont = document.createElement('div');
    cont.className = 'dlg-continue';
    cont.textContent = 'Click here to continue';
    cont.addEventListener('click', () => send({ t: 'dlg', option: -1 }));
    right.appendChild(cont);
    box.addEventListener('click', () => send({ t: 'dlg', option: -1 }));
  }
  box.appendChild(right);
  dlgEl.appendChild(box);
}

function npcTypeFromName(name?: string): string | undefined {
  if (!name) return undefined;
  for (const [id, def] of Object.entries(S.npcDefs)) {
    if (def.name === name) return id;
  }
  return undefined;
}

/** Space/Enter continues a no-option dialogue. Returns true if handled. */
export function dialogueAdvance(): boolean {
  if (S.dlg && (!S.dlg.options || S.dlg.options.length === 0)) {
    send({ t: 'dlg', option: -1 });
    return true;
  }
  return false;
}

// ---------------- level up ----------------
function showLevelUp(skill: string, level: number): void {
  hooks.fireworks?.();
  const el = document.createElement('div');
  el.className = 'modal levelup stone';
  const c = makeTextCanvas('Congratulations!', '#e8d840', 2);
  c.className = 'levelup-title';
  el.appendChild(c);
  const text = document.createElement('div');
  text.className = 'levelup-text';
  text.textContent = `You have advanced a ${skill} level. You are now level ${level}.`;
  el.appendChild(text);
  const btn = document.createElement('button');
  btn.className = 'stone-btn';
  btn.textContent = 'OK';
  btn.addEventListener('click', () => el.remove());
  el.appendChild(btn);
  layer.appendChild(el);
  window.setTimeout(() => el.remove(), 8000);
}

// ---------------- death ----------------
function showDeath(): void {
  sfx('death');
  const flash = document.createElement('div');
  flash.className = 'death-flash';
  document.getElementById('frame')!.appendChild(flash);
  window.setTimeout(() => flash.remove(), 600);
  const el = document.createElement('div');
  el.className = 'death-text';
  el.appendChild(makeTextCanvas('Oh dear, you are dead!', '#e03020', 2));
  document.getElementById('frame')!.appendChild(el);
  window.setTimeout(() => el.remove(), 3000);
}

// ---------------- production (crafting) ----------------
// Client-local panel: listing recipes never simulates anything; each click
// sends {t:'prod'} and the server validates/consumes/grants.
export interface ProdCandidate { idx: number; recipe: Recipe }

let prodEl: HTMLElement | null = null;
let prodList: ProdCandidate[] = [];
let prodTitle = 'Make items';

const PROD_SKILL: Record<Recipe['type'], SkillId> = {
  smelt: 'smithing',
  smith: 'smithing',
  cook: 'cooking',
  craft: 'crafting',
  fletch: 'fletching',
  rune: 'runecrafting',
  fire: 'firemaking',
};

const PROD_TITLE: Record<string, string> = {
  smelt: 'Smelting',
  smith: 'Smithing',
  cook: 'Cooking',
  craft: 'Crafting',
  fletch: 'Fletching',
};

function prodInputs(recipe: Recipe): [string, number][] {
  switch (recipe.type) {
    case 'smelt': return Object.entries(recipe.inputs);
    case 'smith': return Object.entries(recipe.bars);
    case 'cook': return [[recipe.input, 1]];
    case 'craft': return [...Object.entries(recipe.inputs), ...Object.entries(recipe.consume ?? {})];
    case 'fletch': return Object.entries(recipe.inputs);
    case 'rune': return [[recipe.input, 1]];
    case 'fire': return [[recipe.input, 1]];
  }
}

function prodToolKind(recipe: Recipe): string | null {
  if (recipe.type === 'craft') return recipe.tool;
  if (recipe.type === 'fletch') return recipe.tool ?? null;
  return null;
}

function countOwned(itemId: string): number {
  if (!S.self) return 0;
  let n = 0;
  for (const st of S.self.inventory) if (st && st.id === itemId) n += st.qty;
  return n;
}

/** Furnace/anvil/range default action → all recipes of the facility type. */
export function prodCandidatesForObject(kind: string): ProdCandidate[] {
  const type = kind === 'furnace' ? 'smelt' : kind === 'anvil' ? 'smith' : kind === 'range' ? 'cook' : null;
  if (!type) return [];
  const out: ProdCandidate[] = [];
  S.recipes.forEach((recipe, idx) => {
    if (recipe.type === type) out.push({ idx, recipe });
  });
  return out;
}

/**
 * Item-used-on-item candidates: 'craft'/'fletch' recipes (never 'fire')
 * whose tool matches one of the two items (the other being an input), or
 * whose inputs keys exactly match the pair (bow string + unstrung bow...).
 */
export function prodCandidatesForPair(idA: string, idB: string): ProdCandidate[] {
  const out: ProdCandidate[] = [];
  S.recipes.forEach((recipe, idx) => {
    if (recipe.type !== 'craft' && recipe.type !== 'fletch') return;
    const keys = Object.keys(recipe.inputs);
    // exact pair match (stringing bows, tipping arrows)
    const pairMatch = keys.length === 2
      ? keys.includes(idA) && keys.includes(idB)
      : keys.length === 1 && keys[0] === idA && idA === idB;
    // tool match: one item is the tool, the other is a recipe input
    const tool = prodToolKind(recipe);
    let toolMatch = false;
    if (tool) {
      if (S.itemDefs[idA]?.tool?.kind === tool && keys.includes(idB)) toolMatch = true;
      if (S.itemDefs[idB]?.tool?.kind === tool && keys.includes(idA)) toolMatch = true;
    }
    if (pairMatch || toolMatch) out.push({ idx, recipe });
  });
  return out;
}

export function productionOpen(): boolean {
  return prodEl !== null;
}

export function closeProduction(): void {
  if (prodEl) {
    prodEl.remove();
    prodEl = null;
  }
}

export function openProduction(title: string, list: ProdCandidate[]): void {
  prodTitle = title;
  prodList = list;
  if (!prodEl) {
    prodEl = document.createElement('div');
    prodEl.className = 'modal prod-panel stone';
    layer.appendChild(prodEl);
  }
  renderProduction();
}

function renderProduction(): void {
  if (!prodEl) return;
  prodEl.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = prodTitle;
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.textContent = 'X';
  closeBtn.addEventListener('click', closeProduction);
  title.appendChild(closeBtn);
  prodEl.appendChild(title);

  const body = document.createElement('div');
  body.className = 'prod-body';
  for (const { idx, recipe } of prodList) {
    const rowEl = document.createElement('div');
    rowEl.className = 'prod-row';
    // output icon
    const outId = recipe.type === 'fire' ? recipe.input
      : recipe.type === 'cook' || recipe.type === 'rune' ? recipe.output
      : recipe.output.item;
    const outDef = S.itemDefs[outId];
    if (outDef) {
      const icon = renderIcon(outDef.icon, 30, `prod:${outId}`);
      icon.className = 'slot-icon prod-icon';
      rowEl.appendChild(icon);
    }
    // name + level + xp
    const info = document.createElement('div');
    info.className = 'prod-info';
    const nameLine = document.createElement('div');
    nameLine.className = 'prod-name';
    nameLine.textContent = recipe.name;
    info.appendChild(nameLine);
    const sub = document.createElement('div');
    sub.className = 'prod-sub';
    const skill = PROD_SKILL[recipe.type];
    const lvl = levelForXp(S.self?.skills[skill]?.xp ?? 0);
    const lvlSpan = document.createElement('span');
    lvlSpan.textContent = `Lvl ${recipe.level}`;
    lvlSpan.style.color = lvl < recipe.level ? '#e04030' : '#a89e88';
    sub.appendChild(lvlSpan);
    const xpSpan = document.createElement('span');
    xpSpan.textContent = `${recipe.xp} xp`;
    xpSpan.className = 'prod-xp';
    sub.appendChild(xpSpan);
    info.appendChild(sub);
    // inputs vs owned
    const reqs = document.createElement('div');
    reqs.className = 'prod-reqs';
    for (const [id, qty] of prodInputs(recipe)) {
      const owned = countOwned(id);
      const ok = owned >= qty;
      const s = document.createElement('span');
      s.className = 'prod-req';
      s.style.color = ok ? '#40e040' : '#e04030';
      s.textContent = `${qty}x ${S.itemDefs[id]?.name ?? id} ${ok ? '✓' : `(${owned})`}`;
      reqs.appendChild(s);
    }
    const tool = prodToolKind(recipe);
    if (tool) {
      const hasTool = S.self?.inventory.some((st) => st && S.itemDefs[st.id]?.tool?.kind === tool) ?? false;
      const s = document.createElement('span');
      s.className = 'prod-req';
      s.style.color = hasTool ? '#40e040' : '#e04030';
      s.textContent = `(${tool}) ${hasTool ? '✓' : '✗'}`;
      reqs.appendChild(s);
    }
    info.appendChild(reqs);
    rowEl.appendChild(info);

    rowEl.addEventListener('click', () => {
      send({ t: 'prod', idx, amt: 1 });
      sfx('click');
    });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const p = frameRel(e);
      const mk = (label: string, amt: number): MenuEntry => ({
        segs: [{ text: `${label} `, color: '#e8d840' }, { text: recipe.name, color: '#40c0e0' }],
        cb: () => send({ t: 'prod', idx, amt }),
      });
      showMenu(p.x, p.y, [mk('Make 1', 1), mk('Make 5', 5), mk('Make All', 65535)]);
    });
    body.appendChild(rowEl);
  }
  if (prodList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tab-row dim';
    empty.textContent = 'Nothing you can make here.';
    body.appendChild(empty);
  }
  prodEl.appendChild(body);
}

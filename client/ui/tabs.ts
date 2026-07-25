// The 14 right-panel tabs. Every control sends a real protocol message.
import {
  SKILLS, EQUIP_SLOTS, ACTIVE_SKILLS, type SkillId, type EquipSlot,
} from '../../shared/constants.js';
import { xpForLevel, levelForXp, formatStack } from '../../shared/formulas.js';
import type { ItemStack } from '../../shared/types.js';
import { S, on } from '../state.js';
import { send, logout } from '../net.js';
import { renderIcon } from '../icons.js';
import { drawText } from '../font.js';
import { showMenu, type MenuEntry } from './contextmenu.js';
import { promptAmount, openProduction, prodCandidatesForPair, type ProdCandidate } from './modals.js';
import { sfx, playTrack, stopMusic, setMusicVolume, setSfxVolume, TRACK_NAMES, unlockAudio } from '../audio.js';
import { addGameMessage } from './chat.js';

/** Panel title for item-on-item production (craft vs fletch mix). */
function prodPairTitle(cands: ProdCandidate[]): string {
  const types = new Set(cands.map((c) => c.recipe.type));
  if (types.size === 1) {
    const t = [...types][0];
    if (t === 'craft') return 'Crafting';
    if (t === 'fletch') return 'Fletching';
  }
  return 'Make items';
}

export interface TabHooks {
  setBrightness: (v: number) => void;
  setInvertCam: (b: boolean) => void;
  dropOnWorld: (slot: number, clientX: number, clientY: number) => void;
  armUseSlot: (slot: number | null) => void;
}

let hooks: TabHooks;
let stripEl: HTMLElement;
let contentEl: HTMLElement;
let tooltipEl: HTMLElement;
let activeTab = 3; // inventory
let questSel: string | null = null;

// ---------------- pixel-art icons ----------------
const PAL: Record<string, string> = {
  x: '#c0b090', o: '#2a2418', w: '#e8e0d0', y: '#e8d840',
  r: '#e03020', h: '#6a4a2a', b: '#4080e0', g: '#40c060',
};

const TAB_ICONS: Record<string, string[]> = {
  combat: [
    '..........w', '.........ww', '........ww.', '..h....ww..', '...h..ww...', '....hww....',
    '...whw.....', '..ww.h.....', '.ww...h....', 'ww.........', 'w..........',
  ],
  stats: [
    '...........', '.........y.', '.........y.', '......y..y.', '......y..y.', '...y..y..y.',
    '...y..y..y.', '.y..y..y..y', '.y..y..y..y', '.y..y..y..y', '...........',
  ],
  quests: [
    '.....y.....', '.....y.....', '...yyyyy...', '....yyy....', '....yyy....', '..yyyyyyy..',
    '....yyy....', '...yy.yy...', '...y...y...', '...........', '...........',
  ],
  inventory: [
    '....ooo....', '...oxxxo...', '...oxxxo...', '..oxxxxxo..', '..oxoxxxo..', '..oxxxxxo..',
    '..oxxxxxo..', '..oxxxxxo..', '...ooooo...', '...........', '...........',
  ],
  equipment: [
    '...ooooo...', '..oxxxxxo..', '..oxxxxxo..', '..xooxoox..', '..oxxxxxo..', '...oxxxo...',
    '...ooxoo...', '...........', '...........', '...........', '...........',
  ],
  prayer: [
    '.....y.....', '.....y.....', '.....y.....', '..yyyyyyy..', '.....y.....', '.....y.....',
    '.....y.....', '.....y.....', '....y.y....', '...........', '...........',
  ],
  magic: [
    '..oo...oo..', '.oxxo.oxxo.', '.oxxooxxxo.', '.oxxxxxxxo.', '.oxxooxxxo.', '.oxxo.oxxo.',
    '..oo...oo..', '...........', '...........', '...........', '...........',
  ],
  friends: [
    '..oo...oo..', '.owwo.owwo.', '.owwo.owwo.', '..oo...oo..', '...........', '..ooooooo..',
    '.o.......o.', '..ooooooo..', '...........', '...........', '...........',
  ],
  ignore: [
    '..ooooooo..', '.owwwwwwo..', '.owowowwo..', '.owwwwwwo..', '.owooooow..', '.owwwwwwo..',
    '..ooooooo..', '....r.r....', '.....r.....', '....r.r....', '...........',
  ],
  logout: [
    '..ooooo....', '..oxxxxo...', '..oxxxxo...', '..oxxoxo...', '..oxxxxo...', '..oxxxxo...',
    '..oxxxxo...', '..ooooo....', '...........', '...........', '...........',
  ],
  settings: [
    '....o......', '....oo.....', '.....oo....', '..o...oo...', '..ooo..oo..', '..ooo..oo..',
    '..o...oo...', '.....oo....', '....oo.....', '....o......', '...........',
  ],
  emotes: [
    '..ooooo....', '.owwwwwwo..', '.owowowwo..', '.owwwwwwo..', '.owoowowo..', '.owwooowo..',
    '..ooooo....', '...........', '...........', '...........', '...........',
  ],
  music: [
    '.....oooo..', '.....oxxo..', '.....oxxo..', '.....oxxo..', '.....oxxo..', '..oooxxo...',
    '.oxxxxxo...', '.oxxxxo....', '..ooo......', '...........', '...........',
  ],
  clan: [
    '..ooooooo..', '.oxxxxxxxo.', '.oxxoxxxxo.', '.oxxxxxxxo.', '..oxxxxxo..', '...oxxxo...',
    '....oxo....', '.....o.....', '...........', '...........', '...........',
  ],
};

const EMOTE_ICONS: Record<string, string[]> = {
  yes: ['...........', '..........x', '.........xx', '........xx.', '.x....xx...', '.xx..xx....', '..xxxx.....', '...xx......', '...........', '...........', '...........'],
  no: ['...........', '..x.....x..', '..xx...xx..', '...xx.xx...', '....xxx....', '....xxx....', '...xx.xx...', '..xx...xx..', '..x.....x..', '...........', '...........'],
  bow: ['....o......', '...owo.....', '....o......', '....xxx....', '...x..x....', '..x...x....', '.....x.....', '....x.x....', '...x...x...', '...........', '...........'],
  wave: ['..x..x.....', '..x..x..x..', '..x..x..x..', '..x..x..x..', '..xxxxxxx..', '..xxxxxxx..', '...xxxxx...', '...xxxx....', '...........', '...........', '...........'],
  dance: ['.....y.....', '..y..y..y..', '...y.y.y...', '....yyy....', '.yyyyyyyy..', '....yyy....', '...y.y.y...', '..y..y..y..', '.....y.....', '...........', '...........'],
  cheer: ['....x......', '...xxx.....', '..xxxxx....', '.xxxxxxx...', '....x......', '....x......', '....x......', '....x......', '...........', '...........', '...........'],
  laugh: ['..ooooo....', '.owwwwwwo..', '.owowowwo..', '.owwwwwwo..', '.owoowowo..', '.owwooowo..', '..ooooo....', '...........', '...........', '...........', '...........'],
  angry: ['..ooooo....', '.orrrrrro..', '.orrorrro..', '.orrrrrro..', '.orroorro..', '.orrrrrro..', '..ooooo....', '...........', '...........', '...........', '...........'],
};

function paintPixels(rows: string[], scale = 2): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 11 * scale;
  c.height = 11 * scale;
  const g = c.getContext('2d')!;
  for (let y = 0; y < rows.length && y < 11; y++) {
    for (let x = 0; x < rows[y].length && x < 11; x++) {
      const ch = rows[y][x];
      if (ch === '.') continue;
      g.fillStyle = PAL[ch] ?? '#c0b090';
      g.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

// ---------------- init ----------------
const TABS = [
  'combat', 'stats', 'quests', 'inventory', 'equipment', 'prayer', 'magic',
  'friends', 'ignore', 'logout', 'settings', 'emotes', 'music', 'clan',
] as const;
type TabId = (typeof TABS)[number];

export function initTabs(h: TabHooks): void {
  hooks = h;
  stripEl = document.getElementById('tab-strip')!;
  contentEl = document.getElementById('tab-content')!;
  tooltipEl = document.getElementById('tooltip')!;

  TABS.forEach((id, idx) => {
    const b = document.createElement('button');
    b.className = 'tab-btn stone-btn';
    b.dataset.tab = id;
    b.title = id;
    b.appendChild(paintPixels(TAB_ICONS[id], 2));
    b.addEventListener('click', () => {
      setTab(idx);
      sfx('click');
    });
    stripEl.appendChild(b);
  });

  on('inv', () => refreshIf(['inventory', 'magic', 'combat']));
  on('equip', () => refreshIf(['equipment', 'combat']));
  on('stats', () => refreshIf(['stats', 'combat', 'quests']));
  on('prayer', () => refreshIf(['prayer']));
  on('quests', () => refreshIf(['quests']));
  on('friends', () => refreshIf(['friends']));
  on('ignores', () => refreshIf(['ignore']));
  on('clan', () => refreshIf(['clan']));
  on('music', () => refreshIf(['music']));
  on('init', () => refresh());

  setTab(3);
}

function refreshIf(ids: TabId[]): void {
  if (ids.includes(TABS[activeTab])) refresh();
}

export function setTab(idx: number): void {
  activeTab = idx;
  for (const b of stripEl.querySelectorAll('.tab-btn')) {
    b.classList.toggle('active', (b as HTMLElement).dataset.tab === TABS[idx]);
  }
  refresh();
}

export function refresh(): void {
  contentEl.innerHTML = '';
  hideTooltip();
  const id = TABS[activeTab];
  switch (id) {
    case 'combat': return renderCombat();
    case 'stats': return renderStats();
    case 'quests': return renderQuests();
    case 'inventory': return renderInventory();
    case 'equipment': return renderEquipment();
    case 'prayer': return renderPrayer();
    case 'magic': return renderMagic();
    case 'friends': return renderFriends();
    case 'ignore': return renderIgnore();
    case 'logout': return renderLogout();
    case 'settings': return renderSettings();
    case 'emotes': return renderEmotes();
    case 'music': return renderMusic();
    case 'clan': return renderClan();
  }
}

// ---------------- shared bits ----------------
function row(text: string, cls = ''): HTMLElement {
  const el = document.createElement('div');
  el.className = `tab-row ${cls}`;
  el.textContent = text;
  return el;
}

function frameRel(ev: MouseEvent): { x: number; y: number } {
  const frame = document.getElementById('frame')!;
  const r = frame.getBoundingClientRect();
  const scale = r.width / frame.clientWidth || 1;
  return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
}

function showTooltip(html: string, x: number, y: number): void {
  tooltipEl.innerHTML = html;
  tooltipEl.style.left = `${Math.min(x, 720)}px`;
  tooltipEl.style.top = `${Math.max(0, y - 40)}px`;
  tooltipEl.classList.remove('hidden');
}

function hideTooltip(): void {
  if (tooltipEl) tooltipEl.classList.add('hidden');
}

function countInInv(itemId: string): number {
  if (!S.self) return 0;
  let n = 0;
  for (const st of S.self.inventory) if (st && st.id === itemId) n += st.qty;
  return n;
}

function invSlotEl(stack: ItemStack | null, size = 34): HTMLElement {
  const el = document.createElement('div');
  el.className = 'slot inset';
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  if (stack) {
    const def = S.itemDefs[stack.id];
    if (def) {
      const icon = renderIcon(def.icon, size - 4, `t:${stack.id}:${size}`);
      icon.className = 'slot-icon';
      el.appendChild(icon);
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

// ---------------- 1. combat ----------------
const UNARMED_STYLES = [
  { name: 'Accurate', atkType: 'stab' as const, xpMode: 'attack' as const },
  { name: 'Aggressive', atkType: 'crush' as const, xpMode: 'strength' as const },
  { name: 'Defensive', atkType: 'crush' as const, xpMode: 'defence' as const },
  { name: 'Controlled', atkType: 'stab' as const, xpMode: 'shared' as const },
];

function weaponDef() {
  const w = S.self?.equipment.weapon;
  return w ? S.itemDefs[w.id] : undefined;
}

function renderCombat(): void {
  if (!S.self) return;
  const wdef = weaponDef();
  contentEl.appendChild(row(`Weapon: ${wdef ? wdef.name : 'Unarmed'}`, 'bright'));
  const styles = wdef?.equip?.styles ?? UNARMED_STYLES;
  const grid = document.createElement('div');
  grid.className = 'style-grid';
  styles.slice(0, 4).forEach((st, idx) => {
    const b = document.createElement('button');
    b.className = 'stone-btn style-btn' + (S.self!.styleIdx === idx ? ' active' : '');
    b.textContent = st.name;
    const xpLabel = st.xpMode === 'shared' ? 'atk/str/def' : st.xpMode;
    b.title = `${st.atkType} — trains ${xpLabel}`;
    b.addEventListener('click', () => send({ t: 'style', idx }));
    grid.appendChild(b);
  });
  contentEl.appendChild(grid);

  const retRow = document.createElement('label');
  retRow.className = 'tab-row check-row';
  const ret = document.createElement('input');
  ret.type = 'checkbox';
  ret.checked = S.self.autoRetaliate;
  ret.addEventListener('change', () => send({ t: 'retaliate', on: ret.checked }));
  retRow.appendChild(ret);
  retRow.appendChild(document.createTextNode(' Auto-retaliate'));
  contentEl.appendChild(retRow);

  // autocast
  const autoSpell = S.self.autocast ? S.spells.find((s2) => s2.id === S.self!.autocast) : undefined;
  contentEl.appendChild(row(`Autocast: ${autoSpell ? autoSpell.name : 'None'}`));
  const pick = document.createElement('button');
  pick.className = 'stone-btn wide';
  pick.textContent = 'Choose spell';
  pick.addEventListener('click', openSpellPicker);
  contentEl.appendChild(pick);

  contentEl.appendChild(row(`Combat level: ${S.combatLevel}`, 'bright'));
}

function openSpellPicker(): void {
  const overlay = document.createElement('div');
  overlay.className = 'spell-picker stone';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.textContent = 'Autocast spell';
  overlay.appendChild(title);
  const magicLvl = levelForXp(S.self?.skills.magic.xp ?? 0);
  const weapon = weaponDef();
  S.spells.forEach((sp, idx) => {
    const b = document.createElement('button');
    b.className = 'stone-btn spell-pick-row';
    const gated = sp.level > magicLvl;
    b.disabled = gated;
    const runeTxt = Object.entries(sp.runes)
      .map(([r, n]) => {
        const have = weapon?.equip?.providesRune === r ? Infinity : countInInv(r);
        return `${n} ${S.itemDefs[r]?.name ?? r}${have === Infinity ? ' (staff)' : ` (${have})`}`;
      })
      .join(', ');
    b.textContent = `${sp.name} — lvl ${sp.level}${runeTxt ? ` — ${runeTxt}` : ''}`;
    b.addEventListener('click', () => {
      send({ t: 'autocast', spell: sp.id });
      overlay.remove();
      refresh();
    });
    overlay.appendChild(b);
  });
  const none = document.createElement('button');
  none.className = 'stone-btn spell-pick-row';
  none.textContent = 'None (stop autocasting)';
  none.addEventListener('click', () => {
    send({ t: 'autocast', spell: null });
    overlay.remove();
    refresh();
  });
  overlay.appendChild(none);
  const close = document.createElement('button');
  close.className = 'stone-btn spell-pick-row';
  close.textContent = 'Cancel';
  close.addEventListener('click', () => overlay.remove());
  overlay.appendChild(close);
  document.getElementById('modal-layer')!.appendChild(overlay);
}

// ---------------- 2. stats ----------------
const SKILL_COLORS: Record<string, string> = {
  attack: '#c04040', strength: '#c08040', defence: '#808080', ranged: '#40a040',
  magic: '#4060c0', hitpoints: '#c04080', prayer: '#e0d080', woodcutting: '#408040',
  mining: '#786858', fishing: '#4080c0', cooking: '#c06030', firemaking: '#e08020',
  smithing: '#908890', crafting: '#a08050', fletching: '#609060', thieving: '#8060a0',
  runecrafting: '#80c0c0', agility: '#c0c040', herblore: '#50a050', slayer: '#603030',
  farming: '#70a040', construction: '#a07040', hunter: '#a06060',
};

function renderStats(): void {
  if (!S.self) return;
  const grid = document.createElement('div');
  grid.className = 'stats-grid';
  SKILLS.forEach((skill) => {
    const st = S.self!.skills[skill];
    const total = levelForXp(st?.xp ?? 0);
    const cur = st?.current ?? total;
    const cell = document.createElement('canvas');
    cell.className = 'stat-cell inset';
    cell.width = 74;
    cell.height = 26;
    const g = cell.getContext('2d')!;
    g.fillStyle = SKILL_COLORS[skill] ?? '#808080';
    g.fillRect(3, 4, 4, 4);
    drawText(g, 10, 2, skill.slice(0, 11), '#c8c0a8', 1, false);
    drawText(g, 4, 15, `${cur}/${total}`, cur < total ? '#e0a030' : '#e8d840', 1, false);
    cell.addEventListener('mousemove', (e) => {
      const p = frameRel(e);
      const xp = st?.xp ?? 0;
      const next = total >= 99 ? '—' : `${xpForLevel(total + 1) - xp}`;
      const stub = !ACTIVE_SKILLS.includes(skill as SkillId);
      showTooltip(
        `<b>${skill}</b><br>XP: ${xp.toLocaleString()}<br>Next level: ${next}` +
        (stub ? '<br><i>Coming soon</i>' : ''),
        p.x, p.y,
      );
    });
    cell.addEventListener('mouseleave', hideTooltip);
    grid.appendChild(cell);
  });
  contentEl.appendChild(grid);
  contentEl.appendChild(row(`Total level: ${S.totalLevel}`, 'bright'));
  contentEl.appendChild(row(`Combat level: ${S.combatLevel}`, 'bright'));
  contentEl.appendChild(row(`Quest points: ${S.questPoints}`, 'bright'));
}

// ---------------- 3. quests ----------------
function renderQuests(): void {
  contentEl.appendChild(row(`Quest points: ${S.questPoints}`, 'bright'));
  const list = document.createElement('div');
  list.className = 'quest-list';
  for (const q of S.questDefs) {
    const stage = S.questStates[q.id] ?? -1;
    const el = document.createElement('div');
    el.className = 'quest-name';
    el.textContent = q.name;
    el.style.color = stage >= 100 ? '#40e040' : stage >= 0 ? '#e8d840' : '#e04030';
    el.addEventListener('click', () => {
      questSel = q.id;
      refresh();
    });
    list.appendChild(el);
  }
  contentEl.appendChild(list);
  if (questSel) {
    const q = S.questDefs.find((q2) => q2.id === questSel);
    if (q) {
      const stage = S.questStates[q.id] ?? -1;
      const journal = document.createElement('div');
      journal.className = 'quest-journal inset';
      const h = document.createElement('div');
      h.className = 'bright';
      h.textContent = q.name;
      journal.appendChild(h);
      const body = document.createElement('div');
      if (stage >= 100) body.textContent = 'Quest complete!';
      else if (stage < 0) body.textContent = q.description;
      else body.textContent = q.stages[Math.min(stage, q.stages.length - 1)] ?? q.description;
      journal.appendChild(body);
      contentEl.appendChild(journal);
    }
  }
}

// ---------------- 4. inventory ----------------
interface DragState {
  slot: number;
  icon: HTMLCanvasElement | null;
  startX: number;
  startY: number;
  ghost: HTMLElement | null;
  dragging: boolean;
}
let dragState: DragState | null = null;

function renderInventory(): void {
  if (!S.self) return;
  const grid = document.createElement('div');
  grid.className = 'inv-grid';
  S.self.inventory.forEach((st, i) => {
    const el = invSlotEl(st, 44);
    el.dataset.slot = `${i}`;
    if (S.useSlot === i) el.classList.add('armed');
    if (st) {
      const def = S.itemDefs[st.id];
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showItemMenu(e, i, st);
      });
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragState = {
          slot: i,
          icon: def ? renderIcon(def.icon, 36, `d:${st.id}`) : null,
          startX: e.clientX,
          startY: e.clientY,
          ghost: null,
          dragging: false,
        };
      });
    }
    grid.appendChild(el);
  });
  contentEl.appendChild(grid);
}

/** Left-click (no drag) on an inventory slot: default action / use-on. */
function invClick(slot: number): void {
  const st = S.self?.inventory[slot];
  if (!st || !S.self) return;
  if (S.useSlot !== null) {
    if (S.useSlot === slot) {
      S.useSlot = null; // click again to disarm
    } else {
      const used = S.self.inventory[S.useSlot];
      const cands = used ? prodCandidatesForPair(used.id, st.id) : [];
      if (cands.length) {
        openProduction(prodPairTitle(cands), cands); // production takes over; no invUseOnInv
      } else {
        send({ t: 'invUseOnInv', slot: S.useSlot, target: slot });
      }
      S.useSlot = null;
    }
    refresh();
    return;
  }
  const def = S.itemDefs[st.id];
  if (def?.equip) send({ t: 'invAct', slot, act: 'equip' });
  else if (def?.food) send({ t: 'invAct', slot, act: 'eat' });
  else if (def?.bone) send({ t: 'invAct', slot, act: 'bury' });
  else {
    S.useSlot = slot; // plain item: left click = Use (arms targeting)
    addGameMessage(`${def?.name ?? st.id}: click a target to use it on.`);
    refresh();
  }
}

function showItemMenu(e: MouseEvent, slot: number, st: ItemStack): void {
  const def = S.itemDefs[st.id];
  const name = def?.name ?? st.id;
  const p = frameRel(e);
  const entries: MenuEntry[] = [];
  const seg = (verb: string): { text: string; color: string }[] => [
    { text: `${verb} `, color: '#e8d840' }, { text: name, color: '#40c0e0' },
  ];
  const act = (a: string) => () => send({ t: 'invAct', slot, act: a });
  if (def?.equip) entries.push({ segs: seg(def.equip.slot === 'weapon' ? 'Wield' : 'Wear'), cb: act('equip') });
  if (def?.food) entries.push({ segs: seg('Eat'), cb: act('eat') });
  if (def?.bone) entries.push({ segs: seg('Bury'), cb: act('bury') });
  if (def?.icon.shape === 'potion') entries.push({ segs: seg('Empty'), cb: act('empty') });
  entries.push({ segs: seg('Use'), cb: () => { hooks.armUseSlot(slot); refresh(); } });
  entries.push({ segs: seg('Drop'), cb: act('drop') });
  entries.push({
    segs: seg('Examine'),
    cb: () => addGameMessage(def?.examine ?? `It's ${name}.`),
  });
  showMenu(p.x, p.y, entries);
}

function positionGhost(e: PointerEvent | MouseEvent): void {
  if (!dragState?.ghost) return;
  const p = frameRel(e);
  dragState.ghost.style.left = `${p.x - 18}px`;
  dragState.ghost.style.top = `${p.y - 18}px`;
}

function cancelDrag(): void {
  if (dragState?.ghost) dragState.ghost.remove();
  dragState = null;
}

/** Called once from main: global pointermove/pointerup for inventory drag. */
export function initDragGlobal(): void {
  document.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    if (!dragState.dragging) {
      if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) < 5) return;
      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      if (dragState.icon) ghost.appendChild(dragState.icon);
      document.getElementById('frame')!.appendChild(ghost);
      dragState.ghost = ghost;
      dragState.dragging = true;
    }
    positionGhost(e);
  });
  document.addEventListener('pointerup', (e) => {
    if (!dragState) return;
    const state = dragState;
    cancelDrag();
    if (!state.dragging) {
      invClick(state.slot);
      return;
    }
    const from = state.slot;
    const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const slotEl = target?.closest?.('.slot') as HTMLElement | null;
    const inInv = target?.closest?.('.inv-grid');
    if (slotEl && inInv && slotEl.dataset.slot !== undefined) {
      const to = Number(slotEl.dataset.slot);
      if (to === from) return;
      const targetStack = S.self?.inventory[to];
      if (targetStack) {
        const usedStack = S.self?.inventory[from];
        const cands = usedStack ? prodCandidatesForPair(usedStack.id, targetStack.id) : [];
        if (cands.length) openProduction(prodPairTitle(cands), cands);
        else send({ t: 'invUseOnInv', slot: from, target: to });
      } else {
        send({ t: 'invSwap', from, to });
      }
      return;
    }
    const canvas = target?.closest?.('#world');
    if (canvas) hooks.dropOnWorld(from, e.clientX, e.clientY);
  });
}

// ---------------- 5. equipment ----------------
const EQUIP_POS: Record<EquipSlot, [number, number]> = {
  head: [1, 0], cape: [0, 1], amulet: [2, 1], weapon: [0, 2], body: [1, 2],
  shield: [2, 2], legs: [1, 3], hands: [0, 4], feet: [1, 4], ring: [2, 4], ammo: [2, 0],
};

function renderEquipment(): void {
  if (!S.self) return;
  const wrap = document.createElement('div');
  wrap.className = 'equip-wrap';
  const doll = document.createElement('div');
  doll.className = 'equip-doll inset';
  // silhouette
  const sil = document.createElement('canvas');
  sil.width = 30;
  sil.height = 60;
  sil.className = 'equip-sil';
  const sg = sil.getContext('2d')!;
  sg.fillStyle = '#565040';
  sg.beginPath();
  sg.arc(15, 8, 6, 0, Math.PI * 2);
  sg.fill();
  sg.fillRect(8, 15, 14, 22);
  sg.fillRect(9, 37, 5, 21);
  sg.fillRect(16, 37, 5, 21);
  doll.appendChild(sil);
  for (const slot of EQUIP_SLOTS) {
    const [cx, cy] = EQUIP_POS[slot];
    const st = S.self.equipment[slot];
    const el = invSlotEl(st, 30);
    el.classList.add('equip-slot');
    el.style.left = `${4 + cx * 34}px`;
    el.style.top = `${4 + cy * 34}px`;
    el.title = slot;
    if (st) {
      const stack = st;
      el.addEventListener('click', () => send({ t: 'equipRemove', slot }));
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const def = S.itemDefs[stack.id];
        const p = frameRel(e);
        showMenu(p.x, p.y, [
          { segs: [{ text: 'Remove ', color: '#e8d840' }, { text: def?.name ?? stack.id, color: '#40c0e0' }], cb: () => send({ t: 'equipRemove', slot }) },
          { segs: [{ text: 'Examine ', color: '#e8d840' }, { text: def?.name ?? stack.id, color: '#40c0e0' }], cb: () => addGameMessage(def?.examine ?? `It's ${def?.name ?? stack.id}.`) },
        ]);
      });
    }
    doll.appendChild(el);
  }
  wrap.appendChild(doll);

  const b = S.equipBonuses;
  const list = document.createElement('div');
  list.className = 'equip-bonuses';
  const lines: [string, number | undefined][] = [
    ['Stab', b?.astab], ['Slash', b?.aslash], ['Crush', b?.acrush],
    ['Magic', b?.amagic], ['Range', b?.arange],
  ];
  const defLines: [string, number | undefined][] = [
    ['Stab', b?.dstab], ['Slash', b?.dslash], ['Crush', b?.dcrush],
    ['Magic', b?.dmagic], ['Range', b?.drange],
  ];
  const fmt = (v: number | undefined) => (v === undefined ? '-' : v >= 0 ? `+${v}` : `${v}`);
  let html = '<div class="bonus-head">Attack</div>';
  for (const [n, v] of lines) html += `<div><span>${n}</span><span>${fmt(v)}</span></div>`;
  html += '<div class="bonus-head">Defence</div>';
  for (const [n, v] of defLines) html += `<div><span>${n}</span><span>${fmt(v)}</span></div>`;
  html += '<div class="bonus-head">Other</div>';
  html += `<div><span>Strength</span><span>${fmt(b?.strength)}</span></div>`;
  html += `<div><span>Ranged str</span><span>${fmt(b?.rstr)}</span></div>`;
  html += `<div><span>Prayer</span><span>${fmt(b?.pray)}</span></div>`;
  html += `<div><span>Speed</span><span>${b?.speed ?? '-'}</span></div>`;
  list.innerHTML = html;
  wrap.appendChild(list);
  contentEl.appendChild(wrap);
}

// ---------------- 6. prayer ----------------
function renderPrayer(): void {
  if (!S.self) return;
  const pts = S.self.prayerPoints;
  const max = Math.max(1, S.self.prayerMax);
  const barWrap = document.createElement('div');
  barWrap.className = 'prayer-bar inset';
  const fill = document.createElement('div');
  fill.className = 'prayer-fill';
  fill.style.width = `${Math.round((pts / max) * 100)}%`;
  barWrap.appendChild(fill);
  const label = document.createElement('div');
  label.className = 'prayer-label';
  label.textContent = `Prayer ${pts}/${max}`;
  barWrap.appendChild(label);
  contentEl.appendChild(barWrap);

  const lvl = levelForXp(S.self.skills.prayer.xp);
  for (const p of S.prayers) {
    const gated = lvl < p.level;
    const active = S.self.prayersActive.includes(p.id);
    const el = document.createElement('button');
    el.className = 'stone-btn prayer-row' + (active ? ' active' : '');
    el.disabled = gated;
    el.textContent = `${p.name} (${p.level})`;
    el.addEventListener('click', () => send({ t: 'pray', id: p.id, on: !active }));
    contentEl.appendChild(el);
  }
}

// ---------------- 7. magic ----------------
function renderMagic(): void {
  if (!S.self) return;
  if (S.pendingSpell) {
    const hint = row(`Casting ${S.spells.find((s2) => s2.id === S.pendingSpell)?.name ?? ''} — click a target (Esc to cancel)`, 'bright');
    contentEl.appendChild(hint);
  }
  const grid = document.createElement('div');
  grid.className = 'spell-grid';
  const lvl = levelForXp(S.self.skills.magic.xp);
  const weapon = weaponDef();
  for (const sp of S.spells) {
    const el = document.createElement('div');
    el.className = 'slot inset spell-slot';
    const icon = renderIcon(sp.icon, 30, `sp:${sp.id}`);
    icon.className = 'slot-icon';
    el.appendChild(icon);
    const runeEntries = Object.entries(sp.runes);
    const missing = runeEntries.some(([r, n]) => weapon?.equip?.providesRune !== r && countInInv(r) < n);
    const gated = lvl < sp.level;
    if (gated || missing) el.classList.add('disabled');
    el.addEventListener('mousemove', (e) => {
      const p = frameRel(e);
      const runes = runeEntries
        .map(([r, n]) => {
          const have = weapon?.equip?.providesRune === r ? '∞' : `${countInInv(r)}`;
          return `${n}× ${S.itemDefs[r]?.name ?? r} (${have})`;
        })
        .join('<br>');
      showTooltip(`<b>${sp.name}</b> — level ${sp.level}<br>Max hit: ${sp.maxHit}${runes ? `<br>${runes}` : ''}`, p.x, p.y);
    });
    el.addEventListener('mouseleave', hideTooltip);
    el.addEventListener('click', () => {
      if (gated || missing) return;
      // set autocast AND arm a one-off cast: next entity click sends {t:'cast'}
      send({ t: 'autocast', spell: sp.id });
      S.pendingSpell = sp.id;
      addGameMessage(`Casting ${sp.name}: click a target.`);
      sfx('click');
      refresh();
    });
    grid.appendChild(el);
  }
  contentEl.appendChild(grid);
}

// ---------------- 8/9. friends & ignore ----------------
function renderFriends(): void {
  contentEl.appendChild(row('Friends', 'bright'));
  const list = document.createElement('div');
  list.className = 'name-list';
  for (const f of S.friends) {
    const el = document.createElement('div');
    el.className = 'name-row';
    const dot = document.createElement('span');
    dot.className = 'online-dot';
    dot.style.background = f.online ? '#40e040' : '#606060';
    el.appendChild(dot);
    el.appendChild(document.createTextNode(f.name));
    const del = document.createElement('button');
    del.className = 'stone-btn tiny';
    del.textContent = 'X';
    del.addEventListener('click', () => send({ t: 'friend', act: 'del', name: f.name }));
    el.appendChild(del);
    list.appendChild(el);
  }
  contentEl.appendChild(list);
  contentEl.appendChild(addNameRow('Add friend', (name) => send({ t: 'friend', act: 'add', name })));
}

function renderIgnore(): void {
  contentEl.appendChild(row('Ignored players', 'bright'));
  const list = document.createElement('div');
  list.className = 'name-list';
  for (const n of S.ignores) {
    const el = document.createElement('div');
    el.className = 'name-row';
    el.appendChild(document.createTextNode(n));
    const del = document.createElement('button');
    del.className = 'stone-btn tiny';
    del.textContent = 'X';
    del.addEventListener('click', () => send({ t: 'ignore', act: 'del', name: n }));
    el.appendChild(del);
    list.appendChild(el);
  }
  contentEl.appendChild(list);
  contentEl.appendChild(addNameRow('Ignore player', (name) => send({ t: 'ignore', act: 'add', name })));
}

function addNameRow(placeholder: string, cb: (name: string) => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'add-name';
  const input = document.createElement('input');
  input.placeholder = placeholder;
  input.maxLength = 16;
  const btn = document.createElement('button');
  btn.className = 'stone-btn';
  btn.textContent = 'Add';
  const go = () => {
    const name = input.value.trim();
    if (name) cb(name);
    input.value = '';
  };
  btn.addEventListener('click', go);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') go();
  });
  wrap.appendChild(input);
  wrap.appendChild(btn);
  return wrap;
}

// ---------------- 10. logout ----------------
function renderLogout(): void {
  const wrap = document.createElement('div');
  wrap.className = 'logout-wrap';
  const mk = (label: string, cb: () => void) => {
    const b = document.createElement('button');
    b.className = 'stone-btn wide logout-btn';
    b.textContent = label;
    b.addEventListener('click', cb);
    wrap.appendChild(b);
  };
  mk('Logout', () => logout());
  mk('Switch character', () => logout());
  mk('New character (reset)', () => {
    if (window.confirm('Really wipe this character and start over?')) {
      send({ t: 'newCharacter' });
    }
  });
  contentEl.appendChild(wrap);
}

// ---------------- 11. settings ----------------
function renderSettings(): void {
  const num = (key: string, fallback: number) => {
    const v = Number(S.settings[key]);
    return Number.isFinite(v) ? v : fallback;
  };
  const mkSlider = (label: string, key: string, initial: number, apply: (v: number) => void) => {
    const wrapEl = document.createElement('div');
    wrapEl.className = 'tab-row setting-row';
    const lab = document.createElement('span');
    lab.textContent = label;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = `${Math.round(initial * 100)}`;
    slider.addEventListener('input', () => {
      const v = Number(slider.value) / 100;
      apply(v);
      send({ t: 'setting', key, value: v });
    });
    wrapEl.appendChild(lab);
    wrapEl.appendChild(slider);
    contentEl.appendChild(wrapEl);
  };
  mkSlider('Music volume', 'musicVol', num('musicVol', 0.5), setMusicVolume);
  mkSlider('SFX volume', 'sfxVol', num('sfxVol', 0.5), setSfxVolume);
  mkSlider('Brightness', 'brightness', num('brightness', 0.5), (v) => hooks.setBrightness(v));

  const mkToggle = (label: string, key: string, initial: boolean, apply?: (b: boolean) => void) => {
    const wrapEl = document.createElement('label');
    wrapEl.className = 'tab-row check-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = initial;
    box.addEventListener('change', () => {
      apply?.(box.checked);
      send({ t: 'setting', key, value: box.checked });
    });
    wrapEl.appendChild(box);
    wrapEl.appendChild(document.createTextNode(` ${label}`));
    contentEl.appendChild(wrapEl);
  };
  mkToggle('Run mode', 'run', S.you?.run ?? Boolean(S.settings.run), undefined);
  mkToggle('Invert camera', 'invertCam', Boolean(S.settings.invertCam), (b) => hooks.setInvertCam(b));
}

// ---------------- 12. emotes ----------------
const EMOTES = ['yes', 'no', 'bow', 'wave', 'dance', 'cheer', 'laugh', 'angry'] as const;

function renderEmotes(): void {
  const grid = document.createElement('div');
  grid.className = 'emote-grid';
  for (const id of EMOTES) {
    const b = document.createElement('button');
    b.className = 'stone-btn emote-btn';
    b.title = id;
    b.appendChild(paintPixels(EMOTE_ICONS[id], 2));
    b.addEventListener('click', () => send({ t: 'emote', id }));
    grid.appendChild(b);
  }
  contentEl.appendChild(grid);
}

// ---------------- 13. music ----------------
function renderMusic(): void {
  contentEl.appendChild(row('Music', 'bright'));
  for (const name of TRACK_NAMES) {
    const wrapEl = document.createElement('div');
    wrapEl.className = 'music-row';
    const label = document.createElement('span');
    label.textContent = name;
    label.className = 'music-name';
    if (S.musicPlaying && S.musicTrack === name) label.classList.add('playing');
    const btn = document.createElement('button');
    const playing = S.musicPlaying && S.musicTrack === name;
    btn.className = 'stone-btn tiny';
    btn.textContent = playing ? 'Stop' : 'Play';
    btn.addEventListener('click', () => {
      unlockAudio();
      if (playing) {
        send({ t: 'music', track: name, on: false });
        stopMusic();
      } else {
        send({ t: 'music', track: name, on: true });
        playTrack(name);
      }
      S.musicTrack = playing ? null : name;
      S.musicPlaying = !playing;
      refresh();
    });
    wrapEl.appendChild(label);
    wrapEl.appendChild(btn);
    contentEl.appendChild(wrapEl);
  }
  const hint = document.createElement('div');
  hint.className = 'tab-row dim';
  hint.textContent = 'Volume in Settings tab.';
  contentEl.appendChild(hint);
}

// ---------------- 14. clan ----------------
function renderClan(): void {
  if (!S.clan) {
    contentEl.appendChild(row('You are not in a clan.', 'dim'));
    contentEl.appendChild(addNameRow('Clan name', (name) => send({ t: 'clan', act: 'create', name })));
    return;
  }
  contentEl.appendChild(row(S.clan.name, 'bright'));
  const list = document.createElement('div');
  list.className = 'name-list';
  for (const m of S.clan.members) {
    const el = document.createElement('div');
    el.className = 'name-row';
    el.textContent = `${m.name} (${m.rank})`;
    list.appendChild(el);
  }
  contentEl.appendChild(list);
  const leave = document.createElement('button');
  leave.className = 'stone-btn wide';
  leave.textContent = 'Leave clan';
  leave.addEventListener('click', () => send({ t: 'clan', act: 'leave' }));
  contentEl.appendChild(leave);
  const hint = document.createElement('div');
  hint.className = 'tab-row dim';
  hint.textContent = 'Clan chat: prefix messages with /c';
  contentEl.appendChild(hint);
}

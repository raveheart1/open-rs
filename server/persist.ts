// JSON-file persistence: one save per player name under server/saves/.
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EquipSlot } from '../shared/constants.js';
import { BANK_TABS, SPAWN_POINT } from '../shared/constants.js';
import type { ItemStack, Inventory } from '../shared/types.js';
import { INV_SIZE } from '../shared/constants.js';
import type { Player, GameState } from './state.js';
import { newSkillMap } from './state.js';

const savesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'saves');

interface SaveFile {
  name: string;
  x: number; y: number; z: number;
  skills: Player['skills'];
  prayerPoints: number;
  inventory: Inventory;
  equipment: Record<EquipSlot, ItemStack | null>;
  bank: (ItemStack | null)[][];
  bankTab: number;
  quests: Record<string, number>;
  questCounters: Record<string, number>;
  friends: string[]; ignores: string[]; clan: string | null;
  settings: Record<string, unknown>;
  styleIdx: number; autoRetaliate: boolean; autocast: string | null;
  run: boolean;
}

const savePath = (name: string) => path.join(savesDir, `${name.toLowerCase().replace(/[^a-z0-9_ -]/g, '')}.json`);

export function hasSave(name: string): boolean {
  return existsSync(savePath(name));
}

export function deleteSave(name: string): void {
  const p = savePath(name);
  if (existsSync(p)) unlinkSync(p);
}

export function savePlayer(p: Player): void {
  mkdirSync(savesDir, { recursive: true });
  const data: SaveFile = {
    name: p.name,
    x: p.x, y: p.y, z: p.z,
    skills: p.skills,
    prayerPoints: p.prayerPoints,
    inventory: p.inventory,
    equipment: p.equipment,
    bank: p.bank,
    bankTab: p.bankTab,
    quests: p.quests,
    questCounters: p.questCounters,
    friends: p.friends, ignores: p.ignores, clan: p.clan,
    settings: p.settings,
    styleIdx: p.styleIdx, autoRetaliate: p.autoRetaliate, autocast: p.autocast,
    run: p.run,
  };
  writeFileSync(savePath(p.name), JSON.stringify(data));
}

export function loadIntoNewPlayer(g: GameState, name: string, id: number, ws: Player['ws']): Player {
  const base: Player = {
    kind: 'player', id, name, ws,
    x: SPAWN_POINT.x, y: SPAWN_POINT.y, z: SPAWN_POINT.z,
    px: SPAWN_POINT.x, py: SPAWN_POINT.y, dir: 4,
    path: [], run: false,
    anim: 'idle', animTick: 0,
    target: null, cooldown: 0, lastCombatTick: -100,
    overhead: '', overheadUntil: 0,
    skills: newSkillMap(),
    prayerPoints: 1, prayerDrainAcc: 0,
    prayersActive: new Set(),
    inventory: new Array(INV_SIZE).fill(null),
    equipment: { head: null, cape: null, amulet: null, weapon: null, body: null, shield: null, legs: null, hands: null, feet: null, ring: null, ammo: null },
    bank: Array.from({ length: BANK_TABS }, () => []),
    bankTab: 0, notedWithdraw: false,
    quests: {}, questCounters: {},
    friends: [], ignores: [], clan: null,
    settings: {},
    styleIdx: 0, autoRetaliate: true, autocast: null,
    action: null, dialogue: null,
    modalShop: null, modalBank: false,
    stunUntil: 0, dead: false,
  };

  let save: SaveFile | null = null;
  try {
    if (hasSave(name)) save = JSON.parse(readFileSync(savePath(name), 'utf8')) as SaveFile;
  } catch (e) {
    console.warn(`[persist] corrupt save for ${name}, starting fresh`, e);
  }

  if (save) {
    base.x = save.x; base.y = save.y; base.z = save.z;
    base.px = save.x; base.py = save.y;
    base.skills = { ...base.skills, ...save.skills };
    base.prayerPoints = save.prayerPoints ?? 1;
    base.inventory = normalizeInv(save.inventory);
    base.equipment = { ...base.equipment, ...save.equipment };
    base.bank = normalizeBank(save.bank);
    base.bankTab = save.bankTab ?? 0;
    base.quests = save.quests ?? {};
    base.questCounters = save.questCounters ?? {};
    base.friends = save.friends ?? [];
    base.ignores = save.ignores ?? [];
    base.clan = save.clan ?? null;
    base.settings = save.settings ?? {};
    base.styleIdx = save.styleIdx ?? 0;
    base.autoRetaliate = save.autoRetaliate ?? true;
    base.autocast = save.autocast ?? null;
    base.run = save.run ?? false;
  } else {
    // starter kit
    const kit: [string, number][] = [
      ['bronze_axe', 1], ['bronze_pickaxe', 1], ['tinderbox', 1], ['small_fishing_net', 1],
      ['hammer', 1], ['knife', 1], ['coins', 25], ['bread', 2],
    ];
    let i = 0;
    for (const [item, qty] of kit) {
      if (g.data.items[item]) base.inventory[i++] = { id: item, qty };
    }
  }
  return base;
}

function normalizeInv(inv: Inventory | undefined): Inventory {
  const out = new Array(INV_SIZE).fill(null);
  if (Array.isArray(inv)) for (let i = 0; i < Math.min(inv.length, INV_SIZE); i++) out[i] = inv[i] ?? null;
  return out;
}

function normalizeBank(bank: (ItemStack | null)[][] | undefined): (ItemStack | null)[][] {
  const out = Array.from({ length: BANK_TABS }, () => [] as (ItemStack | null)[]);
  if (Array.isArray(bank)) {
    for (let t = 0; t < Math.min(bank.length, BANK_TABS); t++) {
      if (Array.isArray(bank[t])) out[t] = bank[t].map((s) => s ?? null);
    }
  }
  return out;
}

// Core game state: players, npcs, ground items, object states + low-level helpers.
import type { WebSocket } from 'ws';
import type { SkillId, EquipSlot } from '../shared/constants.js';
import { SKILLS, EQUIP_SLOTS, INV_SIZE, BANK_TABS, GROUND_ITEM_DESPAWN } from '../shared/constants.js';
import type {
  Inventory, ItemStack, SkillMap, Bonuses, EntityView, GroundItemView, ObjectView, HitSplat, ChatMsg,
} from '../shared/types.js';
import { ZERO_BONUSES } from '../shared/types.js';
import { xpForLevel, levelForXp, combatLevel } from '../shared/formulas.js';
import type { GameData } from './data.js';
import type { BuiltMap, Collision, NpcSpawn } from './mapbuilder.js';
import type { Point } from './pathfind.js';

// ---------- Actions (skilling loops) ----------
export type Action =
  | { kind: 'resource'; x: number; y: number; z: number; objId: string; wait: number }
  | { kind: 'fish'; x: number; y: number; z: number; objId: string; wait: number };

export interface DialogueState { questId: string | null; npcType: string; nodeId: string }

export interface EntityBase {
  id: number;
  x: number; y: number; z: number;
  px: number; py: number;
  dir: number;
  anim: string; animTick: number;
  target: number | null;
  cooldown: number;
  lastCombatTick: number;
  overhead: string; overheadUntil: number;
}

export interface Player extends EntityBase {
  kind: 'player';
  name: string;
  ws: WebSocket;
  path: Point[];
  run: boolean;
  skills: SkillMap;
  prayerPoints: number;
  prayerDrainAcc: number;
  prayersActive: Set<string>;
  inventory: Inventory;
  equipment: Record<EquipSlot, ItemStack | null>;
  bank: (ItemStack | null)[][];
  bankTab: number;
  notedWithdraw: boolean;
  quests: Record<string, number>;
  questCounters: Record<string, number>;
  friends: string[]; ignores: string[]; clan: string | null;
  settings: Record<string, unknown>;
  styleIdx: number; autoRetaliate: boolean; autocast: string | null;
  action: Action | null;
  dialogue: DialogueState | null;
  modalShop: string | null;
  modalBank: boolean;
  stunUntil: number;
  dead: boolean;
}

export interface Npc extends EntityBase {
  kind: 'npc';
  type: string;
  spawnX: number; spawnY: number;
  wanderRadius: number;
  hp: number;
  dead: boolean;
  respawnAt: number;
  aggroUntil: number;
  guardAggroUntil: number; // town guards alerted by thieving
  pathTarget: Point | null; // next tile to step toward (combat pursuit)
}

export interface GroundItem { uid: number; id: string; qty: number; x: number; y: number; z: number; despawnAt: number }
export interface ObjState { state: string; until: number }
export interface DynObject { id: string; x: number; y: number; z: number; until: number }
export interface ShopState { stock: { item: string; qty: number; def: number }[] }

export interface GameState {
  data: GameData;
  map: BuiltMap;
  col: Collision;
  tick: number;
  players: Map<number, Player>;
  npcs: Map<number, Npc>;
  npcSpawns: NpcSpawn[];
  ground: Map<number, GroundItem>;
  objStates: Map<string, ObjState>;       // key `${x},${y},${z},${id}` -> transient state
  dynObjects: Map<string, DynObject>;     // fires etc, key `${x},${y},${z}`
  shops: Map<string, ShopState>;
  splats: HitSplat[];                     // this tick's splats (cleared after broadcast)
  chats: ChatMsg[];                       // this tick's public chats
  nextPlayerId: number;
  nextNpcId: number;
  nextGroundUid: number;
}

// ---------- small helpers ----------
export const objKey = (x: number, y: number, z: number, id: string) => `${x},${y},${z},${id}`;
export const posKey = (x: number, y: number, z: number) => `${x},${y},${z}`;

export function level(p: Player, s: SkillId): number {
  return levelForXp(p.skills[s].xp);
}

export function currentLevel(p: Player, s: SkillId): number {
  if (s === 'hitpoints' || s === 'prayer') return Math.floor(p.skills[s].current ?? level(p, s));
  return level(p, s);
}

export function send(p: Player, msg: unknown): void {
  if (p.ws.readyState === p.ws.OPEN) p.ws.send(JSON.stringify(msg));
}

export function msg(p: Player, text: string, kind: 'game' | 'filter' | 'warning' = 'game'): void {
  send(p, { t: 'msg', text, kind });
}

export function addXp(g: GameState, p: Player, skill: SkillId, amt: number): void {
  const before = level(p, skill);
  p.skills[skill].xp += amt;
  const after = level(p, skill);
  if (skill === 'hitpoints' && (p.skills.hitpoints.current ?? 0) < 1) p.skills.hitpoints.current = after;
  if (after > before) {
    msg(p, `Congratulations, you just advanced a ${skill} level. You are now level ${after}.`);
    send(p, { t: 'levelup', skill, level: after });
    p.anim = 'emote:levelup'; p.animTick = g.tick;
  }
  sendStats(g, p);
}

export function sendStats(g: GameState, p: Player): void {
  send(p, {
    t: 'stats', skills: p.skills,
    combatLevel: combatLevel({
      attack: level(p, 'attack'), strength: level(p, 'strength'), defence: level(p, 'defence'),
      ranged: level(p, 'ranged'), magic: level(p, 'magic'),
      hitpoints: level(p, 'hitpoints'), prayer: level(p, 'prayer'),
    }),
    totalLevel: SKILLS.reduce((s, k) => s + level(p, k), 0),
    questPoints: questPoints(g, p),
  });
}

export function questPoints(g: GameState, p: Player): number {
  let qp = 0;
  for (const q of g.data.quests) if ((p.quests[q.id] ?? -1) === 100) qp += q.questPoints;
  return qp;
}

// ---------- inventory ----------
export function invCount(p: Player, id: string): number {
  let n = 0;
  for (const it of p.inventory) if (it && it.id === id) n += it.qty;
  return n;
}

export function freeSlots(p: Player): number {
  return p.inventory.filter((s) => !s).length;
}

export function giveItem(g: GameState, p: Player, id: string, qty: number): number {
  const def = g.data.items[id];
  if (!def || qty <= 0) return 0;
  let remaining = qty;
  if (def.stackable) {
    const slot = p.inventory.findIndex((s) => s && s.id === id);
    if (slot >= 0) { p.inventory[slot]!.qty += qty; remaining = 0; }
    else {
      const free = p.inventory.findIndex((s) => !s);
      if (free >= 0) { p.inventory[free] = { id, qty }; remaining = 0; }
    }
  } else {
    while (remaining > 0) {
      const free = p.inventory.findIndex((s) => !s);
      if (free < 0) break;
      p.inventory[free] = { id, qty: 1 };
      remaining--;
    }
  }
  sendInv(p);
  return qty - remaining; // amount actually given
}

export function removeItem(g: GameState, p: Player, id: string, qty: number): boolean {
  if (invCount(p, id) < qty) return false;
  let need = qty;
  for (let i = 0; i < p.inventory.length && need > 0; i++) {
    const s = p.inventory[i];
    if (!s || s.id !== id) continue;
    const take = Math.min(s.qty, need);
    s.qty -= take; need -= take;
    if (s.qty <= 0) p.inventory[i] = null;
  }
  sendInv(p);
  return true;
}

export function sendInv(p: Player): void {
  send(p, { t: 'inv', items: p.inventory });
}

// ---------- equipment ----------
export function equipmentBonuses(g: GameState, p: Player): Bonuses & { speed: number } {
  const out: Bonuses & { speed: number } = { ...ZERO_BONUSES, speed: 4 };
  for (const slot of EQUIP_SLOTS) {
    const st = p.equipment[slot];
    if (!st) continue;
    const def = g.data.items[st.id];
    const eq = def?.equip;
    if (!eq) continue;
    const b = eq.bonuses;
    out.astab += b.astab ?? 0; out.aslash += b.aslash ?? 0; out.acrush += b.acrush ?? 0;
    out.amagic += b.amagic ?? 0; out.arange += b.arange ?? 0;
    out.dstab += b.dstab ?? 0; out.dslash += b.dslash ?? 0; out.dcrush += b.dcrush ?? 0;
    out.dmagic += b.dmagic ?? 0; out.drange += b.drange ?? 0;
    out.strength += b.strength ?? 0; out.rstr += b.rstr ?? 0; out.pray += b.pray ?? 0;
    if (slot === 'weapon' && b.speed) out.speed = b.speed;
  }
  return out;
}

export function weaponStyles(g: GameState, p: Player) {
  const w = p.equipment.weapon;
  const def = w ? g.data.items[w.id] : null;
  if (def?.equip?.styles?.length) return def.equip.styles;
  return [
    { name: 'Punch', atkType: 'crush', xpMode: 'attack' },
    { name: 'Kick', atkType: 'crush', xpMode: 'strength' },
    { name: 'Block', atkType: 'crush', xpMode: 'defence' },
  ] as const;
}

export function sendEquip(g: GameState, p: Player): void {
  send(p, { t: 'equip', items: p.equipment, bonuses: equipmentBonuses(g, p) });
}

export function canEquip(g: GameState, p: Player, id: string): string | null {
  const def = g.data.items[id];
  if (!def?.equip) return "You can't equip that.";
  for (const [skill, req] of Object.entries(def.equip.req ?? {})) {
    if (level(p, skill as SkillId) < (req ?? 1)) {
      return `You need ${skill} level ${req} to equip that.`;
    }
  }
  return null;
}

export function equipItem(g: GameState, p: Player, invSlot: number): void {
  const st = p.inventory[invSlot];
  if (!st) return;
  const err = canEquip(g, p, st.id);
  if (err) { msg(p, err, 'warning'); return; }
  const def = g.data.items[st.id]!;
  const slot = def.equip!.slot;
  // stackable ammo merges onto the existing stack
  if (def.stackable && p.equipment[slot] && p.equipment[slot]!.id === st.id) {
    p.equipment[slot]!.qty += st.qty;
    p.inventory[invSlot] = null;
    sendInv(p); sendEquip(g, p);
    return;
  }
  p.inventory[invSlot] = null;
  const displaced: (ItemStack | null)[] = [];
  if (p.equipment[slot]) { displaced.push(p.equipment[slot]); p.equipment[slot] = null; }
  if (def.equip!.twoHanded && p.equipment.shield && slot !== 'shield') {
    displaced.push(p.equipment.shield); p.equipment.shield = null;
  }
  if (slot === 'shield' && p.equipment.weapon) {
    const wdef = g.data.items[p.equipment.weapon.id];
    if (wdef?.equip?.twoHanded) { displaced.push(p.equipment.weapon); p.equipment.weapon = null; }
  }
  for (const d of displaced) if (d) giveItem(g, p, d.id, d.qty);
  p.equipment[slot] = { id: st.id, qty: st.qty };
  sendInv(p); sendEquip(g, p);
}

export function unequip(g: GameState, p: Player, slot: EquipSlot): void {
  const st = p.equipment[slot];
  if (!st) return;
  if (freeSlots(p) < 1) { msg(p, 'Your inventory is full.', 'warning'); return; }
  p.equipment[slot] = null;
  giveItem(g, p, st.id, st.qty);
  sendEquip(g, p);
}

// ---------- ground items ----------
export function dropGroundItem(g: GameState, id: string, qty: number, x: number, y: number, z: number): void {
  // merge with existing stack of same id on tile
  for (const gi of g.ground.values()) {
    if (gi.id === id && gi.x === x && gi.y === y && gi.z === z && g.data.items[id]?.stackable) {
      gi.qty += qty; gi.despawnAt = g.tick + GROUND_ITEM_DESPAWN;
      return;
    }
  }
  const uid = g.nextGroundUid++;
  g.ground.set(uid, { uid, id, qty, x, y, z, despawnAt: g.tick + GROUND_ITEM_DESPAWN });
}

// ---------- views ----------
export function entityView(g: GameState, e: Player | Npc): EntityView {
  if (e.kind === 'player') {
    const p = e as Player;
    const bodyDef = p.equipment.body ? g.data.items[p.equipment.body.id] : null;
    const legDef = p.equipment.legs ? g.data.items[p.equipment.legs.id] : null;
    const wep = p.equipment.weapon ? g.data.items[p.equipment.weapon.id] : null;
    return {
      id: p.id, kind: 'player', type: 'player', name: p.name,
      combatLevel: combatLevel({
        attack: level(p, 'attack'), strength: level(p, 'strength'), defence: level(p, 'defence'),
        ranged: level(p, 'ranged'), magic: level(p, 'magic'),
        hitpoints: level(p, 'hitpoints'), prayer: level(p, 'prayer'),
      }),
      x: p.x, y: p.y, z: p.z, px: p.px, py: p.py, dir: p.dir,
      anim: p.anim, animTick: p.animTick,
      hp: currentLevel(p, 'hitpoints'), hpMax: level(p, 'hitpoints'),
      inCombat: g.tick - p.lastCombatTick < 8,
      dead: p.dead,
      overhead: g.tick < p.overheadUntil ? p.overhead : undefined,
      options: ['Follow', 'Trade'],
      appearance: {
        torso: bodyDef?.color ?? '#7a6a4a',
        legs: legDef?.color ?? '#5a4a3a',
        skin: '#c8a06a', hair: '#4a3a22',
        weapon: wep?.color,
      },
    };
  }
  const n = e as Npc;
  return {
    id: n.id, kind: 'npc', type: n.type, name: g.data.npcs[n.type]?.name ?? n.type,
    combatLevel: g.data.npcs[n.type]?.level ?? 0,
    x: n.x, y: n.y, z: n.z, px: n.px, py: n.py, dir: n.dir,
    anim: n.anim, animTick: n.animTick,
    hp: n.hp, hpMax: g.data.npcs[n.type]?.stats.hitpoints ?? 1,
    inCombat: g.tick - n.lastCombatTick < 8,
    dead: n.dead,
    overhead: g.tick < n.overheadUntil ? n.overhead : undefined,
    options: g.data.npcs[n.type]?.options ?? [],
  };
}

export function groundView(gi: GroundItem): GroundItemView {
  return { uid: gi.uid, id: gi.id, qty: gi.qty, x: gi.x, y: gi.y, z: gi.z, ticksLeft: 0 };
}

export function objectViewsNear(g: GameState, x: number, y: number, z: number, r: number): ObjectView[] {
  const out: ObjectView[] = [];
  for (const [key, st] of g.objStates) {
    const [ox, oy, oz, ...rest] = key.split(',');
    const ax = +ox, ay = +oy, az = +oz;
    if (az !== z || Math.abs(ax - x) > r || Math.abs(ay - y) > r) continue;
    out.push({ id: rest.join(','), x: ax, y: ay, z: az, state: st.state, stateTicks: Math.max(0, st.until - g.tick) });
  }
  for (const [key, d] of g.dynObjects) {
    const [ax, ay, az] = key.split(',').map(Number);
    if (az !== z || Math.abs(ax - x) > r || Math.abs(ay - y) > r) continue;
    out.push({ id: d.id, x: ax, y: ay, z: az, state: 'burning', stateTicks: Math.max(0, d.until - g.tick) });
  }
  return out;
}

export function setObjState(g: GameState, x: number, y: number, z: number, id: string, state: string, ticks: number): void {
  g.objStates.set(objKey(x, y, z, id), { state, until: g.tick + ticks });
}

export function objState(g: GameState, x: number, y: number, z: number, id: string): string {
  return g.objStates.get(objKey(x, y, z, id))?.state ?? 'normal';
}

export function findStaticObject(g: GameState, x: number, y: number, z: number, id: string) {
  return g.map.objects.find((o) => o.x === x && o.y === y && o.z === z && o.id === id);
}

export function newSkillMap(): SkillMap {
  const out = {} as SkillMap;
  for (const s of SKILLS) out[s] = { xp: 0, current: 1 };
  out.hitpoints = { xp: xpForLevel(10), current: 10 };
  return out;
}

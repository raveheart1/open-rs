// Combat resolution: melee / ranged / magic, pursuit, retaliation, death.
import type { SkillId } from '../shared/constants.js';
import { DEATH_RESPAWN } from '../shared/constants.js';
import {
  meleeMaxHit, rangedMaxHit, accuracyRolls, effectiveLevel, rollDamage,
} from '../shared/formulas.js';
import type { SpellDef } from '../shared/data.js';
import {
  GameState, Player, Npc, level, currentLevel, addXp, msg, send,
  equipmentBonuses, weaponStyles, dropGroundItem, sendInv, sendEquip, giveItem, objState,
} from './state.js';
import { findPath } from './pathfind.js';

export function prayerMult(g: GameState, p: Player, kind: 'attack' | 'strength' | 'defence'): number {
  let m = 1;
  for (const id of p.prayersActive) {
    const def = g.data.prayers.find((d) => d.id === id);
    if (def && 'kind' in def.effect && def.effect.kind === kind) m *= (def.effect as { mult: number }).mult;
  }
  return m;
}

export function hasProtect(g: GameState, p: Player, kind: 'protect_melee' | 'protect_ranged' | 'protect_magic'): boolean {
  for (const id of p.prayersActive) {
    const def = g.data.prayers.find((d) => d.id === id);
    if (def && def.effect.kind === kind) return true;
  }
  return false;
}

export function styleBonus(idx: number, styles: readonly { xpMode: string }[]): { atk: number; str: number; def: number } {
  const mode = styles[Math.min(idx, styles.length - 1)]?.xpMode ?? 'attack';
  if (mode === 'attack') return { atk: 3, str: 0, def: 0 };
  if (mode === 'strength') return { atk: 0, str: 3, def: 0 };
  if (mode === 'defence') return { atk: 0, str: 0, def: 3 };
  if (mode === 'shared') return { atk: 1, str: 1, def: 1 };
  return { atk: 0, str: 0, def: 0 }; // ranged/magic styles: no melee bonus
}

export type AttackKind = 'melee' | 'ranged' | 'magic';

export function playerAttackKind(g: GameState, p: Player): AttackKind {
  const w = p.equipment.weapon ? g.data.items[p.equipment.weapon.id] : null;
  if (p.autocast && w && (w.equip?.providesRune || p.equipment.weapon!.id === 'staff')) return 'magic';
  if (w?.equip?.ranged) return 'ranged';
  return 'melee';
}

export function attackRange(kind: AttackKind): number {
  return kind === 'melee' ? 1 : kind === 'ranged' ? 7 : 8;
}

const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

// Called each tick for a player with a combat target. Returns true if busy fighting.
export function playerCombatTick(g: GameState, p: Player, getNpc: (id: number) => Npc | undefined): boolean {
  if (p.target == null) return false;
  const n = getNpc(p.target);
  if (!n || n.dead || n.z !== p.z) { p.target = null; return false; }
  const kind = playerAttackKind(g, p);
  const range = attackRange(kind);
  const dist = cheb(p.x, p.y, n.x, n.y);

  if (dist > range) {
    // pursue: walk the shortest prefix of the path that ends within attack range
    const path = findPath(g.col, p.z, p.x, p.y, n.x, n.y, 1500);
    if (path.length) {
      let cut = path.length;
      for (let i = 0; i < path.length; i++) {
        if (cheb(path[i].x, path[i].y, n.x, n.y) <= range) { cut = i + 1; break; }
      }
      p.path = path.slice(0, cut);
    }
    return true;
  }

  p.path = [];
  face(p, n.x, n.y);
  if (p.cooldown > 0) return true;
  doPlayerAttack(g, p, n, kind);
  return true;
}

export function doPlayerAttack(g: GameState, p: Player, n: Npc, kind: AttackKind): void {
  const bonuses = equipmentBonuses(g, p);
  const styles = weaponStyles(g, p);
  const style = styles[Math.min(p.styleIdx, styles.length - 1)];
  const sb = styleBonus(p.styleIdx, styles);
  const ndef = g.data.npcs[n.type];
  let maxHit = 1, atkRollInput: { effectiveLevel: number; equipBonus: number };
  const defRoll = { effectiveLevel: ndef.stats.defence + 8, equipBonus: 0 };
  let dmg = 0;
  let hit = false;

  if (kind === 'melee') {
    maxHit = meleeMaxHit(currentLevel(p, 'strength'), prayerMult(g, p, 'strength'), sb.str, bonuses.strength);
    const atkBonus = style.atkType === 'stab' ? bonuses.astab : style.atkType === 'slash' ? bonuses.aslash : bonuses.acrush;
    atkRollInput = { effectiveLevel: effectiveLevel(currentLevel(p, 'attack'), prayerMult(g, p, 'attack'), sb.atk), equipBonus: atkBonus };
    const rolls = accuracyRolls(atkRollInput, defRoll);
    hit = Math.random() < rolls.hitChance;
    dmg = hit ? rollDamage(maxHit) : 0;
    p.anim = 'attack'; p.animTick = g.tick;
    p.cooldown = bonuses.speed || 4;
    awardCombatXp(g, p, dmg, style.xpMode as string);
  } else if (kind === 'ranged') {
    const ammo = p.equipment.ammo;
    const wdef = g.data.items[p.equipment.weapon!.id];
    if (!ammo || !wdef.equip?.ammoKinds?.some((k) => ammo.id.includes(k))) {
      msg(p, 'You need ammunition to use this weapon.', 'warning');
      p.target = null;
      return;
    }
    const ammoDef = g.data.items[ammo.id];
    const arrowStr = (ammoDef?.equip?.bonuses.rstr ?? 0) + (bonuses.rstr ?? 0);
    maxHit = rangedMaxHit(currentLevel(p, 'ranged'), 1, 0, arrowStr);
    atkRollInput = { effectiveLevel: effectiveLevel(currentLevel(p, 'ranged'), 1, 0), equipBonus: bonuses.arange };
    const rolls = accuracyRolls(atkRollInput, defRoll);
    hit = Math.random() < rolls.hitChance;
    dmg = hit ? rollDamage(maxHit) : 0;
    p.anim = 'attack'; p.animTick = g.tick;
    p.cooldown = bonuses.speed || 4;
    // consume ammo
    ammo.qty -= 1;
    if (ammo.qty <= 0) p.equipment.ammo = null;
    sendEquip(g, p);
    awardCombatXp(g, p, dmg, 'ranged');
  } else {
    // magic
    const spell = g.data.spells.find((s) => s.id === p.autocast);
    if (!spell || !consumeRunes(g, p, spell)) {
      msg(p, "You don't have the runes to cast that spell.", 'warning');
      p.target = null;
      return;
    }
    maxHit = spell.maxHit;
    atkRollInput = { effectiveLevel: effectiveLevel(currentLevel(p, 'magic'), 1, 0), equipBonus: bonuses.amagic };
    const rolls = accuracyRolls(atkRollInput, defRoll);
    hit = Math.random() < rolls.hitChance;
    dmg = hit ? rollDamage(maxHit) : 0;
    p.anim = 'attack'; p.animTick = g.tick;
    p.cooldown = 5;
    addXp(g, p, 'magic', spell.xp + dmg * 2);
    if (dmg > 0) addXp(g, p, 'hitpoints', dmg * 1.33);
  }

  p.lastCombatTick = g.tick;
  n.lastCombatTick = g.tick;
  applyDamageToNpc(g, p, n, dmg, hit);
  // NPC retaliates
  if (!n.dead && n.target == null && ndef.attackable) n.target = p.id;
}

function awardCombatXp(g: GameState, p: Player, dmg: number, mode: string): void {
  if (dmg <= 0) return;
  if (mode === 'shared') {
    addXp(g, p, 'attack', (dmg * 4) / 3);
    addXp(g, p, 'strength', (dmg * 4) / 3);
    addXp(g, p, 'defence', (dmg * 4) / 3);
  } else if (mode === 'attack' || mode === 'strength' || mode === 'defence' || mode === 'ranged') {
    addXp(g, p, mode as SkillId, dmg * 4);
  }
  addXp(g, p, 'hitpoints', dmg * 1.33);
}

function consumeRunes(g: GameState, p: Player, spell: SpellDef): boolean {
  const w = p.equipment.weapon ? g.data.items[p.equipment.weapon.id] : null;
  const provided = w?.equip?.providesRune;
  for (const [rune, qty] of Object.entries(spell.runes)) {
    if (rune === provided) continue;
    let have = 0;
    for (const s of p.inventory) if (s && s.id === rune) have += s.qty;
    if (have < qty) return false;
  }
  for (const [rune, qty] of Object.entries(spell.runes)) {
    if (rune === provided) continue;
    let need = qty;
    for (let i = 0; i < p.inventory.length && need > 0; i++) {
      const s = p.inventory[i];
      if (!s || s.id !== rune) continue;
      const take = Math.min(s.qty, need);
      s.qty -= take; need -= take;
      if (s.qty <= 0) p.inventory[i] = null;
    }
  }
  sendInv(p);
  return true;
}

export function applyDamageToNpc(g: GameState, p: Player, n: Npc, dmg: number, hit: boolean): void {
  n.hp -= dmg;
  g.splats.push({ target: n.id, amount: dmg, kind: dmg === 0 ? 'miss' : 'damage' });
  if (n.hp <= 0) killNpc(g, p, n);
}

export function killNpc(g: GameState, p: Player, n: Npc): void {
  const def = g.data.npcs[n.type];
  n.dead = true;
  n.hp = 0;
  n.anim = 'death'; n.animTick = g.tick;
  n.respawnAt = g.tick + def.respawnTicks;
  n.target = null;
  if (p.target === n.id) p.target = null;
  // drops
  for (const d of def.drops ?? []) {
    if (d.rarity > 1 && Math.floor(Math.random() * d.rarity) !== 0) continue;
    const qty = d.min + Math.floor(Math.random() * (d.max - d.min + 1));
    dropGroundItem(g, d.item, qty, n.x, n.y, n.z);
  }
  // quest kill tasks
  for (const q of g.data.quests) {
    if (!q.killTask || q.killTask.npc !== n.type) continue;
    if ((p.quests[q.id] ?? -1) !== q.killTask.stageActive) continue;
    const c = (p.questCounters[q.id] ?? 0) + 1;
    p.questCounters[q.id] = c;
    if (c >= q.killTask.count) {
      p.quests[q.id] = q.killTask.stageActive + 1;
      msg(p, 'You have completed the task. Return to the quest giver.');
      send(p, { t: 'quests', states: p.quests });
    } else {
      msg(p, `${q.name}: ${c} of ${q.killTask.count} slain.`);
    }
  }
}

// ---- NPC side ----
export function npcCombatTick(g: GameState, n: Npc, getPlayer: (id: number) => Player | undefined): void {
  if (n.target == null) return;
  const p = getPlayer(n.target);
  const def = g.data.npcs[n.type];
  if (!p || p.dead || p.z !== n.z) { n.target = null; return; }
  const dist = cheb(n.x, n.y, p.x, p.y);
  if (dist > (def.aggroRadius || 8) + 6 && g.tick > n.aggroUntil) { n.target = null; return; }

  if (dist > 1) {
    const path = findPath(g.col, n.z, n.x, n.y, p.x, p.y, 800);
    if (path.length) {
      // npcs move 1 tile per tick toward the player; actual stepping done by npc ai
      n.pathTarget = path[0];
    }
    return;
  }
  face(n, p.x, p.y);
  if (n.cooldown > 0) return;
  // resolve hit
  const maxHit = def.maxHit;
  const atkRoll = { effectiveLevel: def.stats.attack + 8, equipBonus: 0 };
  const bonuses = equipmentBonuses(g, p);
  const defRollInput = {
    effectiveLevel: effectiveLevel(currentLevel(p, 'defence'), prayerMult(g, p, 'defence'), 0),
    equipBonus: Math.max(bonuses.dstab, bonuses.dslash, bonuses.dcrush),
  };
  const rolls = accuracyRolls(atkRoll, defRollInput);
  const hit = Math.random() < rolls.hitChance;
  let dmg = hit ? rollDamage(maxHit) : 0;
  if (dmg > 0 && hasProtect(g, p, 'protect_melee')) dmg = Math.floor(dmg / 2);
  n.anim = 'attack'; n.animTick = g.tick;
  n.cooldown = def.attackSpeed;
  n.lastCombatTick = g.tick;
  p.lastCombatTick = g.tick;
  applyDamageToPlayer(g, n, p, dmg);
  // auto-retaliate
  if (!p.dead && p.autoRetaliate && p.target == null && def.attackable) {
    p.target = n.id;
  }
}

export function applyDamageToPlayer(g: GameState, src: Npc | null, p: Player, dmg: number): void {
  const hp = currentLevel(p, 'hitpoints') - dmg;
  p.skills.hitpoints.current = hp;
  g.splats.push({ target: p.id, amount: dmg, kind: dmg === 0 ? 'miss' : 'damage' });
  if (hp <= 0) killPlayer(g, p);
}

export function killPlayer(g: GameState, p: Player): void {
  p.dead = true;
  p.anim = 'death'; p.animTick = g.tick;
  send(p, { t: 'death' });
  msg(p, 'Oh dear, you are dead!', 'warning');
  // keep 3 most valuable items (inventory + equipment), drop the rest on the death tile
  const carried: { id: string; qty: number; from: 'inv' | 'equip'; slot: string }[] = [];
  p.inventory.forEach((s, i) => { if (s) carried.push({ id: s.id, qty: s.qty, from: 'inv', slot: `${i}` }); });
  for (const [slot, s] of Object.entries(p.equipment)) if (s) carried.push({ id: s.id, qty: s.qty, from: 'equip', slot });
  const valued = carried
    .map((c) => ({ c, v: (g.data.items[c.id]?.value ?? 0) * (g.data.items[c.id]?.stackable ? 1 : c.qty) }))
    .sort((a, b) => b.v - a.v);
  const keep = new Set(valued.slice(0, 3).map((x) => x.c));
  for (const c of carried) {
    if (keep.has(c)) continue;
    dropGroundItem(g, c.id, c.qty, p.x, p.y, p.z);
    if (c.from === 'inv') p.inventory[+c.slot] = null;
    else p.equipment[c.slot as keyof typeof p.equipment] = null;
  }
  // respawn
  p.x = DEATH_RESPAWN.x; p.y = DEATH_RESPAWN.y; p.z = DEATH_RESPAWN.z;
  p.px = p.x; p.py = p.y;
  p.path = [];
  p.target = null;
  p.action = null;
  p.prayersActive.clear();
  p.prayerPoints = level(p, 'prayer');
  p.skills.hitpoints.current = level(p, 'hitpoints');
  p.dead = false;
  p.anim = 'idle'; p.animTick = g.tick;
  sendInv(p); sendEquip(g, p);
}

export function face(e: { x: number; y: number; dir: number }, tx: number, ty: number): void {
  const dx = tx - e.x, dy = ty - e.y;
  if (!dx && !dy) return;
  // 0=N,1=NE,2=E,3=SE,4=S,5=SW,6=W,7=NW (screen: -y = north)
  const angle = Math.atan2(dy, dx);
  e.dir = ((Math.round(angle / (Math.PI / 4)) + 8) % 8 + 2) % 8;
}

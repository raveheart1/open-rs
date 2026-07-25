// Skilling: gathering loops, fishing, stalls, pickpocket, production recipes,
// firemaking, cooking, bones, food, prayer altars.
import type { SkillId } from '../shared/constants.js';
import { rollGather } from '../shared/formulas.js';
import type { ObjectDef, Recipe } from '../shared/data.js';
import {
  GameState, Player, level, addXp, msg, giveItem, removeItem, invCount, freeSlots,
  setObjState, objState, findStaticObject, sendInv, dropGroundItem, posKey,
} from './state.js';

const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

// best tool tier the player has (equipped weapon or inventory)
export function bestTool(g: GameState, p: Player, kind: string): number {
  let best = 0;
  const check = (id: string) => {
    const t = g.data.items[id]?.tool;
    if (t && t.kind === kind) best = Math.max(best, t.tier ?? 1);
  };
  for (const s of p.inventory) if (s) check(s.id);
  if (p.equipment.weapon) check(p.equipment.weapon.id);
  return best;
}

export function hasTool(g: GameState, p: Player, kind: string): boolean {
  return bestTool(g, p, kind) > 0;
}

// ---- start a gathering loop (tree / rock) ----
export function startResource(g: GameState, p: Player, x: number, y: number, z: number, objId: string): void {
  const def = g.data.objects[objId];
  const res = def?.resource;
  if (!def || !res) return;
  if (objState(g, x, y, z, objId) !== 'normal') { msg(p, 'There is nothing left to gather here.'); return; }
  if (level(p, res.skill) < res.level) {
    msg(p, `You need ${res.skill} level ${res.level} to do that.`, 'warning');
    return;
  }
  if (!hasTool(g, p, res.toolKind)) {
    msg(p, `You need a ${res.toolKind} to do that.`, 'warning');
    return;
  }
  p.action = { kind: 'resource', x, y, z, objId, wait: 1 };
  p.anim = 'gather'; p.animTick = g.tick;
}

export function startFishing(g: GameState, p: Player, x: number, y: number, z: number, objId: string): void {
  const def = g.data.objects[objId];
  if (!def?.fishing) return;
  if (!hasTool(g, p, def.fishing.toolKind)) {
    const names: Record<string, string> = { net: 'small fishing net', rod: 'fishing rod', flyrod: 'fly fishing rod', harpoon: 'harpoon' };
    msg(p, `You need a ${names[def.fishing.toolKind] ?? def.fishing.toolKind} to fish here.`, 'warning');
    return;
  }
  p.action = { kind: 'fish', x, y, z, objId, wait: 1 };
  p.anim = 'gather'; p.animTick = g.tick;
}

// ---- per-tick skilling resolution ----
export function skillingTick(g: GameState, p: Player): void {
  const a = p.action;
  if (!a) return;
  if (cheb(p.x, p.y, a.x, a.y) > 1 || p.z !== a.z) { p.action = null; p.anim = 'idle'; return; }
  const def = g.data.objects[a.objId];
  if (!def) { p.action = null; return; }

  if (a.kind === 'resource') {
    const res = def.resource!;
    if (objState(g, a.x, a.y, a.z, a.objId) !== 'normal') {
      msg(p, 'This resource has been exhausted.');
      p.action = null; p.anim = 'idle';
      return;
    }
    if (freeSlots(p) < 1) { msg(p, 'Your inventory is full.', 'warning'); p.action = null; p.anim = 'idle'; return; }
    if (--a.wait > 0) return;
    a.wait = res.rollEveryTicks;
    p.anim = 'gather'; p.animTick = g.tick;
    const toolTier = bestTool(g, p, res.toolKind);
    const tierBoost = (toolTier - 1) * 12; // better tools gather faster
    if (rollGather(res.low + tierBoost, Math.min(255, res.high + tierBoost), level(p, res.skill))) {
      const qty = res.product.min + Math.floor(Math.random() * (res.product.max - res.product.min + 1));
      giveItem(g, p, res.product.item, qty);
      addXp(g, p, res.skill, res.xp);
      const name = g.data.items[res.product.item]?.name ?? res.product.item;
      msg(p, `You get some ${name.toLowerCase()}.`);
      if (res.respawnTicks > 0) {
        setObjState(g, a.x, a.y, a.z, a.objId, res.depletedState, res.respawnTicks);
        p.action = null; p.anim = 'idle';
      }
    }
  } else if (a.kind === 'fish') {
    const f = def.fishing!;
    if (freeSlots(p) < 1) { msg(p, 'Your inventory is full.', 'warning'); p.action = null; p.anim = 'idle'; return; }
    if (--a.wait > 0) return;
    a.wait = f.rollEveryTicks;
    p.anim = 'gather'; p.animTick = g.tick;
    const unlocked = f.catches.filter((c) => level(p, 'fishing') >= c.level);
    if (!unlocked.length) { msg(p, 'You are not a high enough fishing level to fish here.', 'warning'); p.action = null; p.anim = 'idle'; return; }
    // rod consumes bait, flyrod consumes feathers
    const baitId = f.toolKind === 'rod' ? 'fishing_bait' : f.toolKind === 'flyrod' ? 'feather' : null;
    if (baitId && invCount(p, baitId) < 1) {
      msg(p, `You need ${baitId === 'feather' ? 'feathers' : 'fishing bait'} to fish here.`, 'warning');
      p.action = null; p.anim = 'idle';
      return;
    }
    const pickC = unlocked[Math.floor(Math.random() * unlocked.length)];
    if (rollGather(pickC.low, pickC.high, level(p, 'fishing'))) {
      if (baitId) removeItem(g, p, baitId, 1);
      giveItem(g, p, pickC.item, 1);
      addXp(g, p, 'fishing', pickC.xp);
      msg(p, `You catch a ${g.data.items[pickC.item]?.name.toLowerCase()}.`);
    }
  }
}

// ---- stalls (thieving) ----
export function stealFromStall(g: GameState, p: Player, x: number, y: number, z: number, objId: string, alertGuards: (x: number, y: number, z: number) => void): void {
  const def = g.data.objects[objId];
  const stall = def?.stall;
  if (!stall) return;
  if (objState(g, x, y, z, objId) !== 'normal') { msg(p, 'The stall is empty.'); return; }
  if (level(p, 'thieving') < stall.level) {
    msg(p, `You need thieving level ${stall.level} to steal from this stall.`, 'warning');
    return;
  }
  if (freeSlots(p) < 1) { msg(p, 'Your inventory is full.', 'warning'); return; }
  const loot = stall.loot[Math.floor(Math.random() * stall.loot.length)];
  const qty = loot.min + Math.floor(Math.random() * (loot.max - loot.min + 1));
  giveItem(g, p, loot.item, qty);
  addXp(g, p, 'thieving', stall.xp);
  msg(p, `You steal a ${g.data.items[loot.item]?.name.toLowerCase()}.`);
  setObjState(g, x, y, z, objId, 'depleted', stall.respawnTicks);
  p.anim = 'gather'; p.animTick = g.tick;
  if (Math.random() < 0.25) {
    msg(p, 'The guards spotted you thieving!', 'warning');
    alertGuards(x, y, z);
  }
}

// ---- pickpocket ----
export function doPickpocket(g: GameState, p: Player, n: { type: string; id: number }): void {
  const def = g.data.npcs[n.type];
  const pp = def?.pickpocket;
  if (!pp) return;
  if (level(p, 'thieving') < pp.level) {
    msg(p, `You need thieving level ${pp.level} to pickpocket that.`, 'warning');
    return;
  }
  p.anim = 'gather'; p.animTick = g.tick;
  const chance = 0.4 + (level(p, 'thieving') - pp.level) * 0.02;
  if (Math.random() < chance) {
    const loot = pp.loot[Math.floor(Math.random() * pp.loot.length)];
    const qty = loot.min + Math.floor(Math.random() * (loot.max - loot.min + 1));
    giveItem(g, p, loot.item, qty);
    addXp(g, p, 'thieving', pp.xp);
    msg(p, `You pick the ${def.name.toLowerCase()}'s pocket.`);
  } else {
    msg(p, 'You fail to pick the pocket.', 'warning');
    p.stunUntil = g.tick + pp.stunTicks;
    p.skills.hitpoints.current = Math.max(1, (p.skills.hitpoints.current ?? 1) - pp.damage);
    g.splats.push({ target: p.id, amount: pp.damage, kind: 'damage' });
  }
}

// ---- production recipes (prod message) ----
export function makeRecipe(g: GameState, p: Player, idx: number, amt: number): void {
  const r = g.data.recipes[idx];
  if (!r) return;
  const want = amt >= 65535 ? Infinity : Math.max(1, amt);

  if (r.type === 'rune') {
    // craft all essence at once, qty scales with level
    const essence = invCount(p, r.input);
    if (essence < 1) { msg(p, 'You have no rune essence.', 'warning'); return; }
    if (level(p, 'runecrafting') < r.level) { msg(p, `You need runecrafting level ${r.level}.`, 'warning'); return; }
    removeItem(g, p, r.input, essence);
    const per = 1 + Math.floor(level(p, 'runecrafting') / (r.multiEvery ?? 11));
    giveItem(g, p, r.output, essence * per);
    addXp(g, p, 'runecrafting', r.xp * essence);
    msg(p, `You bind the essence into ${g.data.items[r.output]?.name.toLowerCase()}.`);
    return;
  }

  if (r.type === 'fire') return; // handled by tinderbox use
  if (level(p, skillForRecipe(r)) < r.level) {
    msg(p, `You need ${skillForRecipe(r)} level ${r.level} to make that.`, 'warning');
    return;
  }
  const skill = skillForRecipe(r);
  let made = 0;
  for (let i = 0; i < want; i++) {
    if (!canMake(g, p, r)) break;
    applyConsume(g, p, r);
    if (r.type === 'cook') {
      // burn roll: burnLow at lvl1 -> burnHigh at lvl99, rolled against 256
      const burn = (r.burnLow + ((r.burnHigh - r.burnLow) * (level(p, 'cooking') - 1)) / 98) / 256;
      if (Math.random() < burn) {
        giveItem(g, p, r.burnt, 1);
        msg(p, `You accidentally burn the ${g.data.items[r.input]?.name.toLowerCase()}.`);
      } else {
        giveItem(g, p, r.output, 1);
        addXp(g, p, 'cooking', r.xp);
        msg(p, `You cook the ${g.data.items[r.output]?.name.toLowerCase()}.`);
      }
    } else {
      giveItem(g, p, r.output.item, r.output.qty);
      addXp(g, p, skill, r.xp);
      msg(p, `You make ${r.output.qty > 1 ? `${r.output.qty} x ` : ''}${g.data.items[r.output.item]?.name.toLowerCase()}.`);
    }
    made++;
    if (r.type === 'craft' || r.type === 'fletch') { /* batch-capable */ }
    if (made >= 1 && r.type === 'smelt') { if (!hasInputs(g, p, r.inputs)) break; }
    if (made >= 1 && r.type === 'smith') { if (!hasInputs(g, p, r.bars)) break; }
  }
  if (made === 0) msg(p, "You don't have the required materials.", 'warning');
}

export function skillForRecipe(r: Recipe): SkillId {
  switch (r.type) {
    case 'smelt': case 'smith': return 'smithing';
    case 'cook': return 'cooking';
    case 'craft': return 'crafting';
    case 'fletch': return 'fletching';
    case 'rune': return 'runecrafting';
    case 'fire': return 'firemaking';
  }
}

function hasInputs(g: GameState, p: Player, inputs: Record<string, number>): boolean {
  return Object.entries(inputs).every(([id, q]) => invCount(p, id) >= q);
}

function canMake(g: GameState, p: Player, r: Recipe): boolean {
  if (r.type === 'cook') return invCount(p, r.input) >= 1;
  if (r.type === 'smelt' || r.type === 'craft' || r.type === 'fletch') {
    if ('tool' in r && r.tool && !hasTool(g, p, r.tool)) {
      msg(p, `You need a ${r.tool} to do that.`, 'warning');
      return false;
    }
    if ('consume' in r && r.consume && !hasInputs(g, p, r.consume)) return false;
    return 'inputs' in r && hasInputs(g, p, r.inputs);
  }
  if (r.type === 'smith') {
    if (!hasTool(g, p, 'hammer')) { msg(p, 'You need a hammer to smith.', 'warning'); return false; }
    return hasInputs(g, p, r.bars);
  }
  return false;
}

function applyConsume(g: GameState, p: Player, r: Recipe): void {
  if (r.type === 'cook') { removeItem(g, p, r.input, 1); return; }
  if (r.type === 'smith') { for (const [id, q] of Object.entries(r.bars)) removeItem(g, p, id, q); return; }
  if ('inputs' in r && r.inputs) for (const [id, q] of Object.entries(r.inputs)) removeItem(g, p, id, q);
  if ('consume' in r && r.consume) for (const [id, q] of Object.entries(r.consume)) removeItem(g, p, id, q);
}

// ---- firemaking: tinderbox + log ----
export function lightFire(g: GameState, p: Player, logId: string): boolean {
  const recipe = g.data.recipes.find((r) => r.type === 'fire' && r.input === logId);
  if (!recipe || recipe.type !== 'fire') return false;
  if (level(p, 'firemaking') < recipe.level) {
    msg(p, `You need firemaking level ${recipe.level} to burn that.`, 'warning');
    return true;
  }
  if (!removeItem(g, p, logId, 1)) return true;
  addXp(g, p, 'firemaking', recipe.xp);
  const key = posKey(p.x, p.y, p.z);
  g.dynObjects.set(key, { id: 'fire', x: p.x, y: p.y, z: p.z, until: g.tick + 40 });
  p.anim = 'gather'; p.animTick = g.tick;
  msg(p, 'You light a fire.');
  return true;
}

// ---- cooking via use-on-object (fire / range) ----
export function cookOnObject(g: GameState, p: Player, rawId: string): boolean {
  const recipe = g.data.recipes.find((r) => r.type === 'cook' && r.input === rawId);
  if (!recipe) return false;
  makeRecipe(g, p, g.data.recipes.indexOf(recipe), invCount(p, rawId));
  return true;
}

// ---- bones ----
export function buryBones(g: GameState, p: Player, slot: number): void {
  const st = p.inventory[slot];
  if (!st) return;
  const def = g.data.items[st.id];
  if (!def?.bone) return;
  removeItem(g, p, st.id, 1);
  addXp(g, p, 'prayer', def.bone.xp);
  p.anim = 'gather'; p.animTick = g.tick;
  msg(p, 'You bury the bones.');
}

// ---- food ----
export function eatFood(g: GameState, p: Player, slot: number): void {
  const st = p.inventory[slot];
  if (!st) return;
  const def = g.data.items[st.id];
  if (!def?.food) return;
  const max = level(p, 'hitpoints');
  const cur = p.skills.hitpoints.current ?? max;
  if (cur >= max) { msg(p, 'You are already at full health.'); return; }
  removeItem(g, p, st.id, 1);
  p.skills.hitpoints.current = Math.min(max, cur + def.food.heal);
  g.splats.push({ target: p.id, amount: def.food.heal, kind: 'heal' });
  msg(p, `You eat the ${def.name.toLowerCase()}.`);
}

// ---- prayer altar ----
export function prayAtAltar(g: GameState, p: Player): void {
  p.prayerPoints = level(p, 'prayer');
  p.anim = 'block'; p.animTick = g.tick;
  msg(p, 'You recharge your prayer points.');
}

// ---- rune altar ----
export function craftAtAltar(g: GameState, p: Player, objId: string): void {
  const def = g.data.objects[objId];
  if (def?.kind !== 'altar_rune' || !def.runeAltar) return;
  const idx = g.data.recipes.findIndex((r) => r.type === 'rune' && r.output === def.runeAltar);
  if (idx < 0) return;
  makeRecipe(g, p, idx, 65535);
}

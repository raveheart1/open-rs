// The tick pipeline and every client-intent handler. Server-authoritative.
import type { WebSocket } from 'ws';
import type { SkillId, EquipSlot } from '../shared/constants.js';
import {
  TICK_MS, VIEW_RADIUS, AUTOSAVE_TICKS, SPAWN_POINT,
} from '../shared/constants.js';
import type { C2S, S2C } from '../shared/protocol.js';
import type { TileData } from '../shared/data.js';
import type { EntityView, TickUpdate } from '../shared/types.js';
import type { GameData } from './data.js';
import { buildMap, Collision, type BuiltMap } from './mapbuilder.js';
import { findPath } from './pathfind.js';
import {
  GameState, Player, Npc, level, currentLevel, msg, send, addXp, sendStats,
  giveItem, removeItem, invCount, freeSlots, sendInv, equipItem, unequip, sendEquip,
  dropGroundItem, entityView, groundView, objectViewsNear, objState, questPoints,
  equipmentBonuses, weaponStyles,
} from './state.js';
import {
  playerCombatTick, npcCombatTick, face, killPlayer, applyDamageToPlayer,
} from './combat.js';
import {
  startResource, startFishing, skillingTick, stealFromStall, doPickpocket,
  makeRecipe, lightFire, cookOnObject, buryBones, eatFood, prayAtAltar, craftAtAltar,
} from './skilling.js';
import { spawnAllNpcs, npcTick, occupied, alertGuardsNear } from './npcai.js';
import { startDialogue, dialogueInput, closeDialogue } from './quests.js';
import {
  initShops, openShopFor, closeShop, shopBuy, shopSell, shopsRestockTick,
  openBankFor, closeBank, bankDeposit, bankWithdraw, bankMoveToTab, sendBank,
} from './bankshop.js';
import { loadIntoNewPlayer, savePlayer, deleteSave } from './persist.js';

const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

type Pending =
  | { kind: 'npc'; id: number; opt: number }
  | { kind: 'obj'; x: number; y: number; z: number; id: string; opt: number }
  | { kind: 'ground'; uid: number };

const pendings = new WeakMap<Player, Pending | null>();

export class Game {
  g: GameState;

  constructor(public data: GameData) {
    const map = buildMap(data.maps, data.objects);
    this.g = {
      data, map, col: new Collision(map),
      tick: 0,
      players: new Map(), npcs: new Map(),
      npcSpawns: map.npcSpawns,
      ground: new Map(),
      objStates: new Map(), dynObjects: new Map(),
      shops: new Map(),
      splats: [], chats: [],
      nextPlayerId: 1, nextNpcId: 10000, nextGroundUid: 1,
    };
    initShops(this.g);
    spawnAllNpcs(this.g);
  }

  // ================= login / lifecycle =================
  login(name: string, ws: WebSocket): Player | string {
    const clean = name.trim().slice(0, 16);
    if (!clean) return 'Invalid name.';
    for (const p of this.g.players.values()) {
      if (p.name.toLowerCase() === clean.toLowerCase()) return 'That account is already logged in.';
    }
    const p = loadIntoNewPlayer(this.g, clean, this.g.nextPlayerId++, ws);
    this.g.players.set(p.id, p);
    this.sendInit(p);
    return p;
  }

  newCharacter(p: Player): void {
    savePlayer(p); // snapshot old (paranoia) then wipe
    deleteSave(p.name);
    const fresh = loadIntoNewPlayer(this.g, p.name, p.id, p.ws);
    Object.assign(p, fresh);
    this.sendInit(p);
    msg(p, 'A new adventure begins. Welcome to Eastvale.');
  }

  logout(p: Player): void {
    savePlayer(p);
    this.g.players.delete(p.id);
  }

  private sendInit(p: Player): void {
    const g = this.g;
    const tileData: TileData = { w: g.map.w, h: g.map.h, heights: g.map.heights, colors: g.map.colors, flags: g.map.flags };
    const init: S2C = {
      t: 'init',
      self: {
        name: p.name, x: p.x, y: p.y, z: p.z, run: p.run,
        autoRetaliate: p.autoRetaliate, styleIdx: p.styleIdx, autocast: p.autocast,
        combatLevel: 0, totalLevel: 0, questPoints: questPoints(g, p),
        skills: p.skills, inventory: p.inventory, equipment: p.equipment,
        prayersActive: [...p.prayersActive], prayerPoints: Math.floor(p.prayerPoints), prayerMax: level(p, 'prayer'),
      },
      map: tileData,
      objects: g.map.objects.map((o) => ({ id: o.id, x: o.x, y: o.y, z: o.z })),
      itemDefs: g.data.items,
      recipes: g.data.recipes,
      npcDefs: g.data.npcs,
      objectDefs: g.data.objects,
      spells: g.data.spells,
      prayers: g.data.prayers,
      quests: g.data.quests,
      friends: p.friends,
      ignores: p.ignores,
      clan: p.clan,
      settings: p.settings,
      tick: g.tick,
    };
    send(p, init);
    sendInv(p);
    sendEquip(g, p);
    sendStats(g, p);
    send(p, { t: 'prayer', points: Math.floor(p.prayerPoints), max: level(p, 'prayer'), active: [...p.prayersActive] });
    send(p, { t: 'quests', states: p.quests });
    this.sendFriends(p);
    send(p, { t: 'ignores', list: p.ignores });
    this.sendClan(p);
  }

  // ================= tick =================
  start(): void {
    let last = Date.now();
    setInterval(() => {
      const now = Date.now();
      // catch up if the loop stalled (keep sim steady)
      const steps = Math.max(1, Math.min(4, Math.floor((now - last) / TICK_MS)));
      last = now;
      for (let i = 0; i < steps; i++) this.tick();
    }, TICK_MS);
  }

  tick(): void {
    const g = this.g;
    g.tick++;
    const players = [...g.players.values()];

    for (const p of players) this.playerTick(p);
    npcTick(g, players);

    // ground item despawn
    for (const [uid, gi] of g.ground) {
      if (g.tick >= gi.despawnAt) g.ground.delete(uid);
    }
    // object state expiry
    for (const [key, st] of g.objStates) {
      if (g.tick >= st.until) g.objStates.delete(key);
    }
    // fires burn out
    for (const [key, f] of g.dynObjects) {
      if (g.tick >= f.until) g.dynObjects.delete(key);
    }
    // shops restock
    if (g.tick % 25 === 0) shopsRestockTick(g);
    // autosave
    if (g.tick % AUTOSAVE_TICKS === 0) {
      for (const p of players) savePlayer(p);
    }

    this.broadcast();
    g.splats.length = 0;
    g.chats.length = 0;
  }

  private playerTick(p: Player): void {
    const g = this.g;
    if (p.cooldown > 0) p.cooldown--;

    // prayer drain
    if (p.prayersActive.size > 0) {
      let drain = 0;
      for (const id of p.prayersActive) {
        const def = g.data.prayers.find((d) => d.id === id);
        if (def) drain += def.drainPerTick;
      }
      const bonus = equipmentBonuses(g, p).pray;
      const factor = Math.max(0.35, 1 - bonus * 0.033);
      p.prayerDrainAcc += drain * factor;
      while (p.prayerDrainAcc >= 1) {
        p.prayerDrainAcc -= 1;
        p.prayerPoints -= 1;
      }
      if (p.prayerPoints <= 0) {
        p.prayerPoints = 0;
        p.prayersActive.clear();
        msg(p, 'You have run out of prayer points.', 'warning');
      }
      send(p, { t: 'prayer', points: Math.floor(p.prayerPoints), max: level(p, 'prayer'), active: [...p.prayersActive] });
    }

    if (p.dead) return;
    if (g.tick < p.stunUntil) return; // stunned: no movement/actions

    // combat pursuit (sets path toward target, attacks in range)
    const fighting = p.target != null && playerCombatTick(g, p, (id) => g.npcs.get(id));

    // movement
    if (p.path.length > 0) {
      const steps = p.run ? 2 : 1;
      for (let s = 0; s < steps && p.path.length > 0; s++) {
        const next = p.path[0];
        if (!g.col.canStep(p.x, p.y, next.x, next.y, p.z) || occupied(g, next.x, next.y, p.z, p.id)) {
          // path blocked: give up on this path (classic stalls; we repath on next click)
          if (!occupied(g, next.x, next.y, p.z, p.id)) p.path = [];
          break;
        }
        p.px = p.x; p.py = p.y;
        p.x = next.x; p.y = next.y;
        p.path.shift();
        face(p, next.x * 2 - p.px, next.y * 2 - p.py);
        p.anim = p.run ? 'run' : 'walk';
        p.animTick = g.tick;
        if (s === 0 && p.run && p.path.length === 0) break;
      }
    } else if (!fighting && p.action == null && g.tick - p.animTick > 2
      && p.anim !== 'idle' && !p.anim.startsWith('emote:')) {
      p.anim = 'idle'; p.animTick = g.tick;
    }

    // pending interactions
    const pending = pendings.get(p);
    if (pending) this.resolvePending(p, pending);

    // skilling loops
    skillingTick(g, p);

    // hp regen: +1 every 50 ticks out of combat
    if (g.tick % 50 === 0 && g.tick - p.lastCombatTick > 20) {
      const max = level(p, 'hitpoints');
      const cur = p.skills.hitpoints.current ?? max;
      if (cur < max) p.skills.hitpoints.current = cur + 1;
    }
  }

  private resolvePending(p: Player, pending: Pending): void {
    const g = this.g;
    if (pending.kind === 'npc') {
      const n = g.npcs.get(pending.id);
      if (!n || n.dead || n.z !== p.z) { pendings.set(p, null); return; }
      if (cheb(p.x, p.y, n.x, n.y) <= 1) {
        pendings.set(p, null);
        p.path = [];
        this.execNpcOption(p, n, pending.opt);
      } else {
        p.path = findPath(g.col, p.z, p.x, p.y, n.x, n.y, 1200);
      }
    } else if (pending.kind === 'obj') {
      if (cheb(p.x, p.y, pending.x, pending.y) <= 1 && p.z === pending.z) {
        pendings.set(p, null);
        p.path = [];
        this.execObjOption(p, pending.x, pending.y, pending.z, pending.id, pending.opt);
      }
    } else {
      const gi = g.ground.get(pending.uid);
      if (!gi) { pendings.set(p, null); return; }
      if (cheb(p.x, p.y, gi.x, gi.y) <= 1 && p.z === gi.z) {
        pendings.set(p, null);
        p.path = [];
        this.takeGroundItem(p, pending.uid);
      }
    }
  }

  private broadcast(): void {
    const g = this.g;
    for (const p of g.players.values()) {
      const ents: EntityView[] = [];
      for (const n of g.npcs.values()) {
        if (n.z === p.z && cheb(n.x, n.y, p.x, p.y) <= VIEW_RADIUS) ents.push(entityView(g, n));
      }
      for (const q of g.players.values()) {
        if (q.id !== p.id && q.z === p.z && cheb(q.x, q.y, p.x, p.y) <= VIEW_RADIUS) ents.push(entityView(g, q));
      }
      const ground = [...g.ground.values()]
        .filter((gi) => gi.z === p.z && cheb(gi.x, gi.y, p.x, p.y) <= VIEW_RADIUS)
        .map(groundView);
      const you = {
        ...entityView(g, p),
        run: p.run,
        energy: 100,
      };
      const update: TickUpdate = {
        t: 'tick', n: g.tick,
        you,
        ents,
        objs: objectViewsNear(g, p.x, p.y, p.z, VIEW_RADIUS),
        ground,
        splats: g.splats.filter((s) => s.target === p.id || ents.some((e) => e.id === s.target)),
        chats: g.chats,
      };
      send(p, update);
    }
  }

  // ================= intents =================
  handle(p: Player, m: C2S): void {
    const g = this.g;
    switch (m.t) {
      case 'walk': {
        if (p.dead) return;
        // stunned players queue the walk; movement resumes when the stun ends
        const run = m.run ?? p.run;
        p.run = run;
        p.target = null;
        p.action = null;
        pendings.set(p, null);
        p.path = findPath(g.col, p.z, p.x, p.y, m.x, m.y);
        break;
      }
      case 'npcAct': {
        const n = g.npcs.get(m.id);
        if (!n || n.dead || n.z !== p.z || p.dead) return;
        const def = g.data.npcs[n.type];
        if (!def) return;
        const optName = def.options[m.opt];
        if (!optName) return;
        p.action = null;
        if (optName === 'Attack') {
          if (!def.attackable) return;
          pendings.set(p, null);
          p.target = n.id;
          return;
        }
        if (cheb(p.x, p.y, n.x, n.y) <= 1) this.execNpcOption(p, n, m.opt);
        else {
          pendings.set(p, { kind: 'npc', id: n.id, opt: m.opt });
          p.path = findPath(g.col, p.z, p.x, p.y, n.x, n.y, 1200);
        }
        break;
      }
      case 'objAct': {
        if (p.dead) return;
        p.action = null;
        if (cheb(p.x, p.y, m.x, m.y) <= 1) this.execObjOption(p, m.x, m.y, p.z, m.id, m.opt);
        else {
          pendings.set(p, { kind: 'obj', x: m.x, y: m.y, z: p.z, id: m.id, opt: m.opt });
          p.path = findPath(g.col, p.z, p.x, p.y, m.x, m.y, 1200);
        }
        break;
      }
      case 'groundAct': {
        const gi = g.ground.get(m.uid);
        if (!gi || gi.z !== p.z || p.dead) return;
        if (m.opt !== 0) return; // only Take is server-side; examine is client-local
        p.action = null;
        if (cheb(p.x, p.y, gi.x, gi.y) <= 1) this.takeGroundItem(p, m.uid);
        else {
          pendings.set(p, { kind: 'ground', uid: m.uid });
          p.path = findPath(g.col, p.z, p.x, p.y, gi.x, gi.y, 1200);
        }
        break;
      }
      case 'invAct': this.invAct(p, m.slot, m.act); break;
      case 'invSwap': {
        const a = p.inventory[m.from], b = p.inventory[m.to];
        p.inventory[m.from] = b ?? null;
        p.inventory[m.to] = a ?? null;
        sendInv(p);
        break;
      }
      case 'invUseOnInv': this.useOnInv(p, m.slot, m.target); break;
      case 'invUseOnObj': {
        const st = p.inventory[m.slot];
        if (!st) return;
        if (g.data.items[st.id]?.notedFrom) { msg(p, "You can't use noted items."); return; }
        if (cookOnObject(g, p, st.id)) return;
        msg(p, 'Nothing interesting happens.');
        break;
      }
      case 'invUseOnNpc': {
        msg(p, 'Nothing interesting happens.');
        break;
      }
      case 'equipRemove': unequip(g, p, m.slot as EquipSlot); break;
      case 'style': {
        p.styleIdx = m.idx;
        break;
      }
      case 'retaliate': p.autoRetaliate = m.on; break;
      case 'autocast': {
        if (m.spell == null) { p.autocast = null; break; }
        const spell = g.data.spells.find((s) => s.id === m.spell);
        if (!spell) return;
        if (level(p, 'magic') < spell.level) { msg(p, `You need magic level ${spell.level} to cast that.`, 'warning'); return; }
        p.autocast = m.spell;
        msg(p, `Autocasting ${spell.name}.`);
        break;
      }
      case 'cast': {
        const spell = g.data.spells.find((s) => s.id === m.spell);
        const n = g.npcs.get(m.target);
        if (!spell || !n || n.dead || n.z !== p.z) return;
        if (level(p, 'magic') < spell.level) { msg(p, `You need magic level ${spell.level}.`, 'warning'); return; }
        p.autocast = m.spell;
        p.target = n.id;
        break;
      }
      case 'pray': this.togglePrayer(p, m.id, m.on); break;
      case 'bank': {
        if (!p.modalBank) return;
        if (m.act === 'deposit') bankDeposit(g, p, m.slot, m.amt);
        else bankWithdraw(g, p, m.slot, m.amt, m.noted ?? p.notedWithdraw);
        break;
      }
      case 'bankTab': p.bankTab = Math.max(0, Math.min(8, m.tab)); sendBank(g, p); break;
      case 'bankCollapse': bankMoveToTab(g, p, m.from, m.to); break;
      case 'shop': {
        if (!p.modalShop) return;
        if (m.act === 'buy') shopBuy(g, p, m.slot, m.amt);
        else shopSell(g, p, m.slot, m.amt);
        break;
      }
      case 'prod': makeRecipe(g, p, m.idx, m.amt); break;
      case 'closeModal': {
        if (p.modalBank) closeBank(g, p);
        if (p.modalShop) closeShop(g, p);
        if (p.dialogue) closeDialogue(g, p);
        break;
      }
      case 'dlg': dialogueInput(g, p, m.option); break;
      case 'chat': this.chat(p, m.text); break;
      case 'cmd': this.command(p, m.text); break;
      case 'friend': {
        if (m.act === 'add' && !p.friends.includes(m.name)) p.friends.push(m.name);
        if (m.act === 'del') p.friends = p.friends.filter((f) => f !== m.name);
        this.sendFriends(p);
        break;
      }
      case 'ignore': {
        if (m.act === 'add' && !p.ignores.includes(m.name)) p.ignores.push(m.name);
        if (m.act === 'del') p.ignores = p.ignores.filter((f) => f !== m.name);
        send(p, { t: 'ignores', list: p.ignores });
        break;
      }
      case 'clan': {
        if (m.act === 'create' && m.name) { p.clan = m.name.slice(0, 24); msg(p, `You founded the clan "${p.clan}".`); }
        if (m.act === 'leave') { p.clan = null; msg(p, 'You left the clan.'); }
        this.sendClan(p);
        break;
      }
      case 'setting': {
        p.settings[m.key] = m.value;
        if (m.key === 'run') p.run = !!m.value;
        break;
      }
      case 'emote': {
        p.anim = `emote:${m.id}`;
        p.animTick = g.tick;
        break;
      }
      case 'music': {
        p.settings.musicTrack = m.track;
        p.settings.musicOn = m.on;
        send(p, { t: 'music', track: m.on ? m.track : null, playing: m.on });
        break;
      }
      case 'newCharacter': this.newCharacter(p); break;
      case 'logout': {
        savePlayer(p);
        msg(p, 'Saving game - see you soon!');
        break;
      }
      default: break;
    }
  }

  private invAct(p: Player, slot: number, act: string): void {
    const g = this.g;
    const st = p.inventory[slot];
    if (!st) return;
    const def = g.data.items[st.id];
    if (!def) return;
    if (act === 'examine') { msg(p, def.examine); return; }
    if (def.notedFrom) { msg(p, "You can't use noted items. Swap them at a bank."); return; }
    switch (act) {
      case 'equip': equipItem(g, p, slot); break;
      case 'drop': {
        p.inventory[slot] = null;
        dropGroundItem(g, st.id, st.qty, p.x, p.y, p.z);
        sendInv(p);
        break;
      }
      case 'eat': eatFood(g, p, slot); break;
      case 'bury': buryBones(g, p, slot); break;
      case 'use': msg(p, `Use the ${def.name.toLowerCase()} on something to combine them.`); break;
      default: break;
    }
  }

  private useOnInv(p: Player, a: number, b: number): void {
    const g = this.g;
    const sa = p.inventory[a], sb = p.inventory[b];
    if (!sa || !sb || a === b) return;
    if (g.data.items[sa.id]?.notedFrom || g.data.items[sb.id]?.notedFrom) {
      msg(p, "You can't use noted items.");
      return;
    }
    const ids = [sa.id, sb.id];
    // tinderbox + log => firemaking
    if (ids.includes('tinderbox')) {
      const logId = ids.find((i) => i !== 'tinderbox')!;
      if (lightFire(g, p, logId)) return;
    }
    msg(p, 'Nothing interesting happens.');
  }

  private execNpcOption(p: Player, n: Npc, opt: number): void {
    const g = this.g;
    const def = g.data.npcs[n.type];
    if (!def) return;
    const name = def.options[opt];
    face(p, n.x, n.y);
    switch (name) {
      case 'Talk-to': startDialogue(g, p, n.type); break;
      case 'Trade': if (def.shop) openShopFor(g, p, def.shop); break;
      case 'Bank': openBankFor(g, p); break;
      case 'Pickpocket': doPickpocket(g, p, n); break;
      case 'Attack': if (def.attackable) p.target = n.id; break;
      default: break;
    }
  }

  private execObjOption(p: Player, x: number, y: number, z: number, id: string, opt: number): void {
    const g = this.g;
    const def = g.data.objects[id];
    if (!def) return;
    const optName = def.options[opt];
    face(p, x, y);
    // resource gathering
    if (def.resource && (optName === def.options[0] || optName?.match(/chop|mine/i))) {
      startResource(g, p, x, y, z, id);
      return;
    }
    if (def.fishing) { startFishing(g, p, x, y, z, id); return; }
    if (def.stall) {
      stealFromStall(g, p, x, y, z, id, (sx, sy, sz) => alertGuardsNear(g, sx, sy, sz, [...g.players.values()], p.id));
      return;
    }
    switch (def.kind) {
      case 'altar_prayer': prayAtAltar(g, p); break;
      case 'altar_rune': craftAtAltar(g, p, id); break;
      case 'bank': openBankFor(g, p); break;
      case 'ladder_up': case 'ladder_down': {
        if (def.ladderTo) {
          p.x = def.ladderTo.x; p.y = def.ladderTo.y; p.z = def.ladderTo.z;
          p.px = p.x; p.py = p.y;
          p.path = []; p.target = null; p.action = null;
          msg(p, def.kind === 'ladder_down' ? 'You climb down the ladder.' : 'You climb up the ladder.');
        }
        break;
      }
      // furnace/anvil/range: production UI is client-driven via 'prod'; nothing to do here
      default: break;
    }
  }

  private takeGroundItem(p: Player, uid: number): void {
    const g = this.g;
    const gi = g.ground.get(uid);
    if (!gi) return;
    const def = g.data.items[gi.id];
    if (!def) { g.ground.delete(uid); return; }
    const canTake = def.stackable ? (invCount(p, gi.id) > 0 || freeSlots(p) > 0) : freeSlots(p) >= gi.qty;
    if (!canTake) { msg(p, 'Your inventory is full.', 'warning'); return; }
    const taken = giveItem(g, p, gi.id, gi.qty);
    if (taken >= gi.qty) g.ground.delete(uid);
    else gi.qty -= taken;
  }

  private togglePrayer(p: Player, id: string, on: boolean): void {
    const g = this.g;
    const def = g.data.prayers.find((d) => d.id === id);
    if (!def) return;
    if (on) {
      if (level(p, 'prayer') < def.level) { msg(p, `You need prayer level ${def.level} to use that.`, 'warning'); return; }
      if (p.prayerPoints <= 0) { msg(p, 'You have run out of prayer points. Recharge at an altar.', 'warning'); return; }
      // protect prayers are mutually exclusive
      if (def.effect.kind.startsWith('protect_')) {
        for (const active of [...p.prayersActive]) {
          const ad = g.data.prayers.find((d) => d.id === active);
          if (ad && ad.effect.kind.startsWith('protect_')) p.prayersActive.delete(active);
        }
      }
      p.prayersActive.add(id);
    } else {
      p.prayersActive.delete(id);
    }
    send(p, { t: 'prayer', points: Math.floor(p.prayerPoints), max: level(p, 'prayer'), active: [...p.prayersActive] });
  }

  private chat(p: Player, text: string): void {
    const g = this.g;
    const clean = text.slice(0, 80);
    if (!clean) return;
    if (clean.startsWith('/c ')) {
      if (!p.clan) { msg(p, 'You are not in a clan.'); return; }
      g.chats.push({ from: p.name, text: clean.slice(3), kind: 'clan' });
    } else {
      g.chats.push({ from: p.name, text: clean, kind: 'public' });
      p.overhead = clean;
      p.overheadUntil = g.tick + 4;
    }
  }

  private command(p: Player, text: string): void {
    const g = this.g;
    const cmd = text.replace(/^::/, '').trim().toLowerCase();
    if (cmd === 'players') {
      const names = [...g.players.values()].map((q) => q.name);
      msg(p, `${names.length} player(s) online: ${names.join(', ')}`);
    } else if (cmd === 'help') {
      msg(p, 'Commands: ::players ::pos ::save ::empty');
    } else if (cmd === 'pos') {
      msg(p, `You are at ${p.x}, ${p.y}, z${p.z}. Tick ${g.tick}.`);
    } else if (cmd === 'save') {
      savePlayer(p);
      msg(p, 'Game saved.');
    } else if (cmd === 'empty') {
      p.inventory = p.inventory.map(() => null);
      sendInv(p);
      msg(p, 'Inventory emptied.');
    } else {
      msg(p, `Unknown command: ${cmd}`);
    }
  }

  private sendFriends(p: Player): void {
    const g = this.g;
    send(p, {
      t: 'friends',
      list: p.friends.map((name) => ({
        name,
        online: [...g.players.values()].some((q) => q.name.toLowerCase() === name.toLowerCase()),
      })),
    });
  }

  private sendClan(p: Player): void {
    const g = this.g;
    if (!p.clan) { send(p, { t: 'clan', name: null, members: [] }); return; }
    const members = [...g.players.values()]
      .filter((q) => q.clan === p.clan)
      .map((q) => ({ name: q.name, rank: q.id === p.id ? 'Owner' : 'Member' }));
    send(p, { t: 'clan', name: p.clan, members });
  }
}

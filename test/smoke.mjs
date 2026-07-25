// End-to-end smoke test: scripted playthrough over the real ws protocol.
// Usage: node test/smoke.mjs   (server must be running: npm run dev or tsx server/index.ts)
// Covers: login, walk, chat commands, bank, shop, quest start, woodcutting,
// firemaking, combat + drops + looting, equipment, prayer (bury), death +
// respawn, persistence across reconnect.
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapSurface = JSON.parse(readFileSync(path.join(root, 'data', 'map_surface.json'), 'utf8'));
const objects = JSON.parse(readFileSync(path.join(root, 'data', 'objects.json'), 'utf8'));
const items = JSON.parse(readFileSync(path.join(root, 'data', 'items.json'), 'utf8'));

const NAME = 'smoketest' + Math.floor(Math.random() * 1000);
let failures = 0;
let checks = 0;

function ok(cond, label) {
  checks++;
  if (cond) console.log(`  ok - ${label}`);
  else { failures++; console.error(`  FAIL - ${label}`); }
}

class Client {
  constructor() { this.msgs = []; this.tick = null; this.inv = []; this.equip = null; this.stats = null; }
  connect() {
    this.ws = new WebSocket('ws://localhost:8090');
    this.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      this.msgs.push(m);
      if (m.t === 'tick') this.tick = m;
      if (m.t === 'inv') this.inv = m.items;
      if (m.t === 'equip') this.equip = m;
      if (m.t === 'stats') this.stats = m;
    });
    return new Promise((res, rej) => { this.ws.on('open', res); this.ws.on('error', rej); });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  last(type) { for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].t === type) return this.msgs[i]; return null; }
  all(type) { return this.msgs.filter((m) => m.t === type); }
  async waitFor(pred, timeoutMs = 20000, label = 'condition') {
    const t0 = Date.now();
    for (;;) {
      const r = pred();
      if (r) return r;
      if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}`);
      await new Promise((r2) => setTimeout(r2, 120));
    }
  }
  invCount(id) { return this.inv.reduce((n, s) => n + (s && s.id === id ? s.qty : 0), 0); }
  skillXp(skill) { return this.stats?.skills?.[skill]?.xp ?? 0; }
  get you() { return this.tick?.you; }
}

const nearest = (c, objId) => {
  let best = null, bd = 1e9;
  for (const o of mapSurface.objects) {
    if (o.id !== objId) continue;
    const d = Math.abs(o.x - c.you.x) + Math.abs(o.y - c.you.y);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
};
const findNpc = (c, type) => c.tick?.ents.find((e) => e.kind === 'npc' && e.type === type && !e.dead);

async function walkTo(c, x, y, timeoutMs = 30000) {
  const t0 = Date.now();
  for (;;) {
    c.send({ t: 'walk', x, y, run: true });
    try {
      await c.waitFor(() => c.you && (c.you.x === x && c.you.y === y ? true :
        (Math.abs(c.you.x - x) + Math.abs(c.you.y - y) <= 1 ? 'close' : null)), 8000, 'walk step');
      return;
    } catch {
      if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for walk to ${x},${y}`);
    }
  }
}

async function main() {
  const c = new Client();
  await c.connect();
  console.log(`playing as ${NAME}`);

  // ---- login ----
  c.send({ t: 'login', name: NAME });
  const init = await c.waitFor(() => c.last('init'), 10000, 'init');
  ok(init.self.name === NAME, 'login + init received');
  ok(init.map.heights.length === 128 * 128 * 2, 'map data for 2 z-levels');
  ok(Object.keys(init.itemDefs).length > 100, `item defs loaded (${Object.keys(init.itemDefs).length})`);
  ok(init.recipes.length > 30, `recipes loaded (${init.recipes.length})`);
  await c.waitFor(() => c.tick, 5000, 'first tick');
  ok(c.you.x === 64 && c.you.y === 72, `spawn at town square (${c.you.x},${c.you.y})`);
  ok(c.invCount('bronze_axe') === 1, 'starter kit has bronze axe');

  // ---- walk + commands ----
  await walkTo(c, 64, 70);
  ok(true, 'click-to-move works');
  c.send({ t: 'cmd', text: '::players' });
  await c.waitFor(() => c.all('msg').some((m) => m.text.includes('player(s) online')), 5000, '::players');
  ok(true, '::players command');
  c.send({ t: 'chat', text: 'hello world' });
  await c.waitFor(() => c.all('tick').some((t) => t.chats.some((ch) => ch.text === 'hello world')), 5000, 'public chat');
  ok(true, 'public chat broadcast');

  // ---- bank ----
  const booth = nearest(c, 'bank_booth');
  ok(!!booth, 'bank booth exists on map');
  await walkTo(c, booth.x, booth.y + 1, 30000);
  c.send({ t: 'objAct', x: booth.x, y: booth.y, id: 'bank_booth', opt: 0 });
  const bank = await c.waitFor(() => c.last('bank') && c.last('bank').open ? c.last('bank') : null, 10000, 'bank open');
  ok(true, 'bank opens');
  const breadSlot = c.inv.findIndex((s) => s && s.id === 'bread');
  c.send({ t: 'bank', act: 'deposit', slot: breadSlot, amt: 1 });
  await c.waitFor(() => c.last('bank')?.tabs?.[0]?.items?.some((s) => s && s.id === 'bread'), 5000, 'deposit bread');
  ok(true, 'deposit item into bank');
  c.send({ t: 'bank', act: 'withdraw', slot: c.last('bank').tabs[0].items.findIndex((s) => s && s.id === 'bread'), amt: 1 });
  await c.waitFor(() => c.invCount('bread') >= 1, 5000, 'withdraw bread');
  ok(true, 'withdraw item from bank');
  c.send({ t: 'closeModal' });
  await c.waitFor(() => c.last('bank') && c.last('bank').open === false, 5000, 'bank close');

  // ---- shop ----
  const keeper = findNpc(c, 'shopkeeper');
  // walk toward general store until shopkeeper visible
  await walkTo(c, 56, 67, 30000);
  const keeper2 = await c.waitFor(() => findNpc(c, 'shopkeeper'), 15000, 'shopkeeper visible');
  const tradeOpt = 1; // options ['Talk-to','Trade']
  c.send({ t: 'npcAct', id: keeper2.id, opt: tradeOpt });
  await c.waitFor(() => c.last('shop')?.open, 10000, 'shop open');
  ok(true, 'shop opens via Trade');
  const shop = c.last('shop').shop;
  const hammerSlot = shop.stock.findIndex((s) => s && s.id === 'hammer');
  const coinsBefore = c.invCount('coins');
  const hammersBefore = c.invCount('hammer');
  c.send({ t: 'shop', act: 'buy', slot: hammerSlot, amt: 1 });
  await c.waitFor(() => c.invCount('coins') < coinsBefore, 5000, 'buy spends coins');
  ok(true, `buy spends coins (${coinsBefore} -> ${c.invCount('coins')})`);
  ok(c.invCount('hammer') === hammersBefore + 1, 'bought hammer appears in inventory');
  const coinsAfterBuy = c.invCount('coins');
  const hammerInv = c.inv.findIndex((s) => s && s.id === 'hammer');
  c.send({ t: 'shop', act: 'sell', slot: hammerInv, amt: 1 });
  await c.waitFor(() => c.invCount('hammer') === hammersBefore, 5000, 'sell hammer');
  ok(c.invCount('coins') > coinsAfterBuy, 'sell item back to shop for coins');
  c.send({ t: 'closeModal' });

  // ---- quest start (The Baker's Appetite) ----
  await walkTo(c, 64, 67, 30000);
  const baker = await c.waitFor(() => findNpc(c, 'baker_elma'), 15000, 'baker visible');
  c.send({ t: 'npcAct', id: baker.id, opt: 0 });
  const dlg = await c.waitFor(() => c.last('dlg')?.view ? c.last('dlg').view : null, 10000, 'dialogue open');
  ok(true, `quest dialogue opens ("${dlg.text.slice(0, 40)}...")`);
  // advance dialogue: click options until quest started (choose first option when offered)
  for (let i = 0; i < 12; i++) {
    const v = c.last('dlg')?.view;
    if (!v) break;
    c.send({ t: 'dlg', option: v.options ? 0 : -1 });
    await new Promise((r) => setTimeout(r, 400));
  }
  await c.waitFor(() => {
    const q = c.last('quests');
    return q && (q.states['bakers_appetite'] ?? -1) >= 0;
  }, 5000, 'quest started');
  ok(true, 'quest "The Baker\'s Appetite" started via dialogue');
  c.send({ t: 'closeModal' });

  // ---- woodcutting ----
  const tree = nearest(c, 'tree_normal');
  ok(!!tree, 'tree exists');
  await walkTo(c, tree.x, tree.y + 1, 60000);
  c.send({ t: 'objAct', x: tree.x, y: tree.y, id: 'tree_normal', opt: 0 });
  await c.waitFor(() => c.invCount('logs') >= 1, 30000, 'chop logs');
  ok(c.skillXp('woodcutting') > 0, `woodcutting xp gained (${c.skillXp('woodcutting')})`);

  // ---- firemaking ----
  const tinder = c.inv.findIndex((s) => s && s.id === 'tinderbox');
  const log = c.inv.findIndex((s) => s && s.id === 'logs');
  c.send({ t: 'invUseOnInv', slot: tinder, target: log });
  await c.waitFor(() => c.skillXp('firemaking') > 0, 8000, 'light fire');
  ok(true, 'firemaking: lit a fire');

  // ---- equip ----
  const axeSlot = c.inv.findIndex((s) => s && s.id === 'bronze_axe');
  c.send({ t: 'invAct', slot: axeSlot, act: 'equip' });
  await c.waitFor(() => c.equip?.items?.weapon?.id === 'bronze_axe', 5000, 'equip axe');
  ok(true, 'equip bronze axe');
  ok(c.equip.bonuses.strength > 0, 'equipment bonuses aggregate');

  // ---- combat: kill a chicken, loot drops ----
  await walkTo(c, 86, 70, 60000);
  const chicken = await c.waitFor(() => findNpc(c, 'chicken'), 15000, 'chicken visible');
  const atkOpt = 1; // options ['Talk-to','Attack'] -> find index dynamically
  const atkIdx = (init.npcDefs['chicken'].options || []).indexOf('Attack');
  c.send({ t: 'npcAct', id: chicken.id, opt: atkIdx });
  await c.waitFor(() => c.all('tick').some((t) => t.splats.length > 0), 20000, 'hitsplats');
  ok(true, 'hitsplats appear in combat');
  await c.waitFor(() => c.tick.ground.some((gi) => gi.id === 'bones'), 40000, 'bones drop');
  ok(true, 'npc drops appear on death');
  const bones = c.tick.ground.find((gi) => gi.id === 'bones');
  c.send({ t: 'groundAct', uid: bones.uid, opt: 0 });
  await c.waitFor(() => c.invCount('bones') >= 1, 15000, 'take bones');
  ok(true, 'pick up ground drop');
  ok(c.skillXp('attack') + c.skillXp('strength') + c.skillXp('defence') > 0, 'combat xp gained');
  ok(c.skillXp('hitpoints') > 0, 'hitpoints xp gained');

  // ---- prayer: bury bones ----
  const bonesSlot = c.inv.findIndex((s) => s && s.id === 'bones');
  c.send({ t: 'invAct', slot: bonesSlot, act: 'bury' });
  await c.waitFor(() => c.skillXp('prayer') > 0, 8000, 'bury bones');
  ok(true, 'bury bones for prayer xp');

  // ---- death & respawn: pick a fight with a guard ----
  await walkTo(c, 76, 62, 60000);
  const guard = await c.waitFor(() => findNpc(c, 'guard'), 15000, 'guard visible');
  const gAtk = (init.npcDefs['guard'].options || []).indexOf('Attack');
  c.send({ t: 'npcAct', id: guard.id, opt: gAtk });
  const death = await c.waitFor(() => c.last('death'), 90000, 'death');
  ok(true, 'death message received');
  await c.waitFor(() => c.you && !c.you.dead && c.you.x === 64 && c.you.y === 72, 10000, 'respawn at town square');
  ok(true, 'respawn at town square');
  ok(c.inv.filter(Boolean).length <= 3, `kept at most 3 items on death (${c.inv.filter(Boolean).length})`);

  // ---- persistence: logout, reconnect, verify ----
  const xpBefore = c.skillXp('woodcutting');
  c.send({ t: 'logout' });
  await new Promise((r) => setTimeout(r, 500));
  c.ws.close();
  await new Promise((r) => setTimeout(r, 500));

  const c2 = new Client();
  await c2.connect();
  c2.send({ t: 'login', name: NAME });
  await c2.waitFor(() => c2.last('stats'), 10000, 'relogin stats');
  ok(Math.floor(c2.skillXp('woodcutting')) === Math.floor(xpBefore), `woodcutting xp persisted (${Math.floor(xpBefore)})`);
  ok(true, 'character restored after relog');
  c2.ws.close();

  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}

process.on('unhandledRejection', (e) => { console.error('FATAL', e); process.exit(1); });
setTimeout(() => { console.error('GLOBAL TIMEOUT'); process.exit(1); }, 8 * 60 * 1000);
main();

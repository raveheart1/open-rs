// Deep systems test: mining, smelting, smithing, fishing, cooking, quest
// completion, runecrafting, thieving, ranged combat + ammo, prayer altar.
// Usage: node test/systems.mjs (server must be running)
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const recipes = JSON.parse(readFileSync(path.join(root, 'data', 'recipes.json'), 'utf8'));

const NAME = 'systemstest' + Math.floor(Math.random() * 1000);
let failures = 0, checks = 0;
function ok(cond, label) {
  checks++;
  if (cond) console.log(`  ok - ${label}`);
  else { failures++; console.error(`  FAIL - ${label}`); }
}

class Client {
  constructor() { this.msgs = []; this.tick = null; this.inv = []; this.equip = null; this.stats = null; this.questStates = {}; }
  connect() {
    this.ws = new WebSocket('ws://localhost:8090');
    this.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      this.msgs.push(m);
      if (m.t === 'tick') this.tick = m;
      if (m.t === 'inv') this.inv = m.items;
      if (m.t === 'equip') this.equip = m;
      if (m.t === 'stats') this.stats = m;
      if (m.t === 'quests') this.questStates = m.states;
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
  invSlot(id) { return this.inv.findIndex((s) => s && s.id === id); }
  skillXp(skill) { return this.stats?.skills?.[skill]?.xp ?? 0; }
  get you() { return this.tick?.you; }
}

async function walkTo(c, x, y, timeoutMs = 60000) {
  const t0 = Date.now();
  for (;;) {
    c.send({ t: 'walk', x, y, run: true });
    try {
      await c.waitFor(() => c.you && Math.max(Math.abs(c.you.x - x), Math.abs(c.you.y - y)) <= 1, 8000, `walk step`);
      return;
    } catch {
      if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for walk to ${x},${y}`);
      // resend (interrupted by combat/stun)
    }
  }
}
const findNpc = (c, type) => c.tick?.ents.find((e) => e.kind === 'npc' && e.type === type && !e.dead);

async function main() {
  const c = new Client();
  await c.connect();
  console.log(`playing as ${NAME}`);
  c.send({ t: 'login', name: NAME });
  const init = await c.waitFor(() => c.last('init'), 10000, 'init');
  await c.waitFor(() => c.tick, 5000, 'first tick');
  const optIdx = (npcType, name) => (init.npcDefs[npcType].options || []).indexOf(name);
  const recipeIdx = (type, outId) => recipes.findIndex((r) =>
    (r.type === type) && (r.output === outId || r.output?.item === outId));

  // ---- mining: copper + tin at the mine ----
  await walkTo(c, 97, 34, 90000); // mine center-ish; rocks nearby
  // find nearest copper rock from init objects
  const rocks = init.objects.filter((o) => o.id === 'rock_copper');
  let nearestRock = rocks.sort((a, b) => (Math.abs(a.x - c.you.x) + Math.abs(a.y - c.you.y)) - (Math.abs(b.x - c.you.x) + Math.abs(b.y - c.you.y)))[0];
  await walkTo(c, nearestRock.x, nearestRock.y + 1, 60000);
  c.send({ t: 'objAct', x: nearestRock.x, y: nearestRock.y, id: 'rock_copper', opt: 0 });
  await c.waitFor(() => c.invCount('copper_ore') >= 1, 40000, 'mine copper');
  ok(c.skillXp('mining') > 0, `mined copper ore (xp ${c.skillXp('mining')})`);
  const tinRocks = init.objects.filter((o) => o.id === 'rock_tin');
  nearestRock = tinRocks.sort((a, b) => (Math.abs(a.x - c.you.x) + Math.abs(a.y - c.you.y)) - (Math.abs(b.x - c.you.x) + Math.abs(b.y - c.you.y)))[0];
  await walkTo(c, nearestRock.x, nearestRock.y + 1, 60000);
  c.send({ t: 'objAct', x: nearestRock.x, y: nearestRock.y, id: 'rock_tin', opt: 0 });
  await c.waitFor(() => c.invCount('tin_ore') >= 1, 40000, 'mine tin');
  ok(true, 'mined tin ore');

  // ---- rune essence + air runes ----
  const ess = init.objects.filter((o) => o.id === 'rock_essence')[0];
  await walkTo(c, ess.x, ess.y + 1, 60000);
  c.send({ t: 'objAct', x: ess.x, y: ess.y, id: 'rock_essence', opt: 0 });
  await c.waitFor(() => c.invCount('rune_essence') >= 2, 40000, 'mine essence x2');
  ok(true, 'mined rune essence');
  const airAltar = init.objects.find((o) => o.id === 'altar_air');
  await walkTo(c, airAltar.x, airAltar.y + 1, 90000);
  c.send({ t: 'objAct', x: airAltar.x, y: airAltar.y, id: 'altar_air', opt: 0 });
  await c.waitFor(() => c.invCount('air_rune') >= 2, 15000, 'craft air runes');
  ok(c.skillXp('runecrafting') > 0, `runecrafting works (xp ${c.skillXp('runecrafting')})`);

  // ---- smelt bronze + smith a dagger ----
  const furnace = init.objects.find((o) => o.id === 'furnace');
  await walkTo(c, furnace.x + 1, furnace.y, 90000);
  c.send({ t: 'prod', idx: recipeIdx('smelt', 'bronze_bar'), amt: 1 });
  await c.waitFor(() => c.invCount('bronze_bar') >= 1, 10000, 'smelt bronze bar');
  ok(c.skillXp('smithing') > 0, 'smelted bronze bar');
  c.send({ t: 'prod', idx: recipeIdx('smith', 'bronze_dagger'), amt: 1 });
  await c.waitFor(() => c.invCount('bronze_dagger') >= 1, 10000, 'smith bronze dagger');
  ok(true, 'smithed a bronze dagger at the anvil');

  // ---- fishing + cooking (retry until 2 successfully cooked) ----
  const net = init.objects.filter((o) => o.id === 'fish_net_spot')[0];
  const range = init.objects.find((o) => o.id === 'range');
  for (let round = 0; round < 3 && c.invCount('shrimps') < 2; round++) {
    await walkTo(c, net.x - 1, net.y, 90000);
    const rawBefore = c.invCount('raw_shrimps');
    c.send({ t: 'objAct', x: net.x, y: net.y, id: 'fish_net_spot', opt: 0 });
    await c.waitFor(() => c.invCount('raw_shrimps') >= rawBefore + 4, 90000, 'catch shrimps');
    if (round === 0) ok(c.skillXp('fishing') > 0, 'caught raw shrimps');
    await walkTo(c, range.x, range.y + 1, 90000);
    c.send({ t: 'prod', idx: recipeIdx('cook', 'shrimps'), amt: 65535 });
    await c.waitFor(() => c.invCount('raw_shrimps') === 0, 15000, 'cook shrimps');
  }
  ok(true, `cooked shrimps (${c.invCount('shrimps')} good, ${c.invCount('burnt_shrimp')} burnt)`);

  // ---- complete The Baker's Appetite if we have 2 cooked ----
  if (c.invCount('shrimps') >= 2) {
    await walkTo(c, 64, 67, 60000);
    // talk through the dialogue repeatedly: first conversation accepts the
    // quest, a later one (stage 0 + hasItems) hands the shrimps in
    for (let convo = 0; convo < 3 && (c.questStates['bakers_appetite'] ?? -1) < 100; convo++) {
      const baker = await c.waitFor(() => findNpc(c, 'baker_elma'), 15000, 'baker');
      c.send({ t: 'npcAct', id: baker.id, opt: optIdx('baker_elma', 'Talk-to') });
      await c.waitFor(() => c.last('dlg')?.view, 10000, 'baker dialogue');
      for (let i = 0; i < 14; i++) {
        const v = c.last('dlg')?.view;
        if (!v) break;
        c.send({ t: 'dlg', option: v.options ? 0 : -1 });
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    ok((c.questStates['bakers_appetite'] ?? -1) === 100, 'completed The Baker\'s Appetite');
    ok(c.stats.questPoints >= 1, `quest points awarded (${c.stats.questPoints})`);
  } else {
    ok(false, 'not enough cooked shrimps to finish quest (burn luck)');
  }

  // ---- thieving: pickpocket a man + steal from stall ----
  const man = await c.waitFor(() => findNpc(c, 'man'), 15000, 'man npc');
  const coinsBefore = c.invCount('coins');
  for (let i = 0; i < 8 && c.invCount('coins') <= coinsBefore; i++) {
    c.send({ t: 'npcAct', id: man.id, opt: optIdx('man', 'Pickpocket') });
    await new Promise((r) => setTimeout(r, 1500));
  }
  ok(c.skillXp('thieving') > 0, `pickpocketing grants thieving xp (${c.skillXp('thieving')})`);
  const stall = init.objects.find((o) => o.id === 'stall_bakery');
  await walkTo(c, stall.x, stall.y + 1, 60000);
  c.send({ t: 'objAct', x: stall.x, y: stall.y, id: 'stall_bakery', opt: 0 });
  await c.waitFor(() => c.all('msg').some((m) => m.text.includes('steal') || m.text.includes('Steal')), 10000, 'steal from stall');
  ok(true, 'stole from bakery stall');

  // ---- ranged: buy shortbow + arrows, shoot a chicken ----
  await walkTo(c, 72, 67, 60000);
  const garrick = await c.waitFor(() => findNpc(c, 'garrick'), 15000, 'garrick');
  c.send({ t: 'npcAct', id: garrick.id, opt: optIdx('garrick', 'Trade') });
  const shopMsg = await c.waitFor(() => c.last('shop')?.open ? c.last('shop').shop : null, 10000, 'weapon shop');
  const bowSlot = shopMsg.stock.findIndex((s) => s && s.id === 'shortbow');
  const arrowSlot = shopMsg.stock.findIndex((s) => s && s.id === 'bronze_arrow');
  c.send({ t: 'shop', act: 'buy', slot: arrowSlot, amt: 20 });
  await c.waitFor(() => c.invCount('bronze_arrow') >= 20, 10000, 'buy arrows');
  c.send({ t: 'shop', act: 'buy', slot: bowSlot, amt: 1 });
  await c.waitFor(() => c.invCount('shortbow') >= 1, 10000, 'buy shortbow');
  c.send({ t: 'closeModal' });
  c.send({ t: 'invAct', slot: c.invSlot('shortbow'), act: 'equip' });
  await c.waitFor(() => c.equip?.items?.weapon?.id === 'shortbow', 5000, 'equip bow');
  c.send({ t: 'invAct', slot: c.invSlot('bronze_arrow'), act: 'equip' });
  await c.waitFor(() => c.equip?.items?.ammo?.id === 'bronze_arrow', 5000, 'equip arrows');
  ok(true, 'equipped shortbow + arrows');
  await walkTo(c, 84, 70, 60000);
  const chicken = await c.waitFor(() => findNpc(c, 'chicken'), 15000, 'chicken');
  const arrowsBefore = c.equip?.items?.ammo?.qty ?? 0;
  // retry the attack until damage lands (level-1 ranged whiffs a lot)
  for (let tries = 0; tries < 6 && c.skillXp('ranged') === 0; tries++) {
    const target = findNpc(c, 'chicken') ?? chicken;
    c.send({ t: 'npcAct', id: target.id, opt: optIdx('chicken', 'Attack') });
    await c.waitFor(() => c.skillXp('ranged') > 0, 15000, 'ranged xp').catch(() => null);
  }
  await c.waitFor(() => c.skillXp('ranged') > 0, 5000, 'ranged xp final');
  ok(true, 'ranged combat grants xp');
  await c.waitFor(() => (c.equip?.items?.ammo?.qty ?? 0) < arrowsBefore, 15000, 'ammo consumed');
  ok(true, `arrows consumed (${arrowsBefore} -> ${c.equip?.items?.ammo?.qty ?? 0})`);

  // ---- prayer altar ----
  const pAltar = init.objects.find((o) => o.id === 'altar_prayer');
  await walkTo(c, pAltar.x, pAltar.y + 1, 90000);
  c.send({ t: 'objAct', x: pAltar.x, y: pAltar.y, id: 'altar_prayer', opt: 0 });
  await c.waitFor(() => c.last('prayer') && c.last('prayer').points >= 1, 10000, 'pray at altar');
  ok(true, 'prayer altar restores points');

  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}

process.on('unhandledRejection', (e) => { console.error('FATAL', e); process.exit(1); });
setTimeout(() => { console.error('GLOBAL TIMEOUT'); process.exit(1); }, 10 * 60 * 1000);
main();

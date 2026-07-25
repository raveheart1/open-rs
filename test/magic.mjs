// Magic end-to-end: mine essence, craft air + mind runes, buy a staff,
// autocast Wind Strike, kill a goblin with spell damage.
// Usage: node test/magic.mjs (server must be running)
import { WebSocket } from 'ws';

const NAME = 'magictest' + Math.floor(Math.random() * 1000);
let failures = 0, checks = 0;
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
      await new Promise((r2) => setTimeout(r2, 150));
    }
  }
  invCount(id) { return this.inv.reduce((n, s) => n + (s && s.id === id ? s.qty : 0), 0); }
  invSlot(id) { return this.inv.findIndex((s) => s && s.id === id); }
  skillXp(skill) { return this.stats?.skills?.[skill]?.xp ?? 0; }
  get you() { return this.tick?.you; }
}

async function walkTo(c, x, y, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    c.send({ t: 'walk', x, y, run: true });
    try {
      await c.waitFor(() => c.you && Math.max(Math.abs(c.you.x - x), Math.abs(c.you.y - y)) <= 1, 8000, 'walk step');
      return;
    } catch {
      if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for walk to ${x},${y}`);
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

  // mine 17 essence (never depletes; non-stackable, sized to fit inventory)
  const ess = init.objects.filter((o) => o.id === 'rock_essence')[0];
  await walkTo(c, ess.x, ess.y + 1);
  c.send({ t: 'objAct', x: ess.x, y: ess.y, id: 'rock_essence', opt: 0 });
  await c.waitFor(() => c.invCount('rune_essence') >= 17, 240000, 'mine 17 essence');
  ok(true, 'mined 17 rune essence');

  // air runes (levels rc to 2: 17 x 5 xp = 85)
  const air = init.objects.find((o) => o.id === 'altar_air');
  await walkTo(c, air.x, air.y + 1);
  c.send({ t: 'objAct', x: air.x, y: air.y, id: 'altar_air', opt: 0 });
  await c.waitFor(() => c.invCount('air_rune') >= 17, 15000, 'craft air runes');
  ok(c.skillXp('runecrafting') >= 83, `runecrafting level 2 reached (xp ${Math.floor(c.skillXp('runecrafting'))})`);

  // mine 10 more, craft mind runes (need rc 2)
  await walkTo(c, ess.x, ess.y + 1);
  c.send({ t: 'objAct', x: ess.x, y: ess.y, id: 'rock_essence', opt: 0 });
  await c.waitFor(() => c.invCount('rune_essence') >= 10, 180000, 'mine 10 more essence');
  const mind = init.objects.find((o) => o.id === 'altar_mind');
  await walkTo(c, mind.x, mind.y + 1);
  c.send({ t: 'objAct', x: mind.x, y: mind.y, id: 'altar_mind', opt: 0 });
  await c.waitFor(() => c.invCount('mind_rune') >= 1, 15000, 'craft mind runes');
  ok(true, 'crafted mind runes at the mind altar');

  // buy + equip staff
  await walkTo(c, 72, 67);
  const garrick = await c.waitFor(() => findNpc(c, 'garrick'), 20000, 'garrick');
  c.send({ t: 'npcAct', id: garrick.id, opt: (init.npcDefs['garrick'].options || []).indexOf('Trade') });
  const shop = await c.waitFor(() => c.last('shop')?.open ? c.last('shop').shop : null, 10000, 'weapon shop');
  const staffSlot = shop.stock.findIndex((s) => s && s.id === 'staff');
  c.send({ t: 'shop', act: 'buy', slot: staffSlot, amt: 1 });
  await c.waitFor(() => c.invCount('staff') >= 1, 10000, 'buy staff');
  c.send({ t: 'closeModal' });
  c.send({ t: 'invAct', slot: c.invSlot('staff'), act: 'equip' });
  await c.waitFor(() => c.equip?.items?.weapon?.id === 'staff', 5000, 'equip staff');
  ok(true, 'staff equipped');

  // autocast + kill a goblin
  c.send({ t: 'autocast', spell: 'wind_strike' });
  await c.waitFor(() => c.all('msg').some((m) => m.text.includes('Autocasting')), 5000, 'autocast set');
  await walkTo(c, 34, 52);
  const goblin = await c.waitFor(() => findNpc(c, 'goblin'), 20000, 'goblin');
  const airBefore = c.invCount('air_rune');
  c.send({ t: 'npcAct', id: goblin.id, opt: (init.npcDefs['goblin'].options || []).indexOf('Attack') });
  await c.waitFor(() => c.skillXp('magic') > 0, 60000, 'magic xp from spell damage');
  ok(true, `magic xp from casting (${Math.floor(c.skillXp('magic'))})`);
  await c.waitFor(() => c.invCount('air_rune') < airBefore || c.invCount('mind_rune') === 0, 15000, 'runes consumed');
  ok(true, 'runes consumed per cast');
  await c.waitFor(() => c.skillXp('hitpoints') > 0, 60000, 'spell kill progresses');
  ok(true, 'spell combat resolves vs goblin');

  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}

process.on('unhandledRejection', (e) => { console.error('FATAL', e); process.exit(1); });
setTimeout(() => { console.error('GLOBAL TIMEOUT'); process.exit(1); }, 12 * 60 * 1000);
main();

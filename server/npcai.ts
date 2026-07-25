// NPC lifecycle: spawning, wandering, aggression, respawning.
import type { GameState, Npc, Player } from './state.js';
import { npcCombatTick, face } from './combat.js';
import type { NpcSpawn } from './mapbuilder.js';

const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

export function spawnAllNpcs(g: GameState): void {
  for (const s of g.npcSpawns) spawnNpc(g, s);
}

export function spawnNpc(g: GameState, s: NpcSpawn): Npc | null {
  const def = g.data.npcs[s.id];
  if (!def) return null;
  const id = g.nextNpcId++;
  const n: Npc = {
    kind: 'npc', id, type: s.id,
    x: s.x, y: s.y, z: s.z, px: s.x, py: s.y, dir: 4,
    spawnX: s.x, spawnY: s.y,
    wanderRadius: s.wanderRadius ?? def.wanderRadius,
    hp: def.stats.hitpoints,
    dead: false, respawnAt: 0,
    target: null, cooldown: 0,
    lastCombatTick: -100,
    aggroUntil: 0, guardAggroUntil: 0,
    pathTarget: null,
    anim: 'idle', animTick: 0,
    overhead: '', overheadUntil: 0,
  };
  g.npcs.set(id, n);
  return n;
}

export function npcTick(g: GameState, players: Player[]): void {
  for (const n of g.npcs.values()) {
    const def = g.data.npcs[n.type];
    if (!def) continue;
    if (n.dead) {
      if (g.tick >= n.respawnAt) respawnNpc(g, n);
      continue;
    }
    if (n.cooldown > 0) n.cooldown--;

    // Aggression scan (aggressive npcs + alerted guards)
    if (n.target == null && def.attackable !== false) {
      for (const p of players) {
        if (p.dead || p.z !== n.z) continue;
        const guardAlert = n.type === 'guard' && g.tick < n.guardAggroUntil;
        const natural = def.aggressive && cheb(n.x, n.y, p.x, p.y) <= def.aggroRadius
          && cheb(n.x, n.y, n.spawnX, n.spawnY) <= def.aggroRadius + n.wanderRadius + 2;
        if (guardAlert || natural) {
          n.target = p.id;
          n.aggroUntil = g.tick + 100;
          break;
        }
      }
    }

    const before = { x: n.x, y: n.y };
    if (n.target != null) {
      const p = players.find((pl) => pl.id === n.target);
      npcCombatTick(g, n, (id) => players.find((pl) => pl.id === id));
      // step toward pathTarget set by combat pursuit
      if (n.pathTarget && n.target != null) {
        tryStep(g, n, n.pathTarget.x, n.pathTarget.y);
        n.pathTarget = null;
      } else if (p && cheb(n.x, n.y, p.x, p.y) > 10) {
        n.target = null; // lost them
      }
    } else {
      // wander: ~1 in 12 ticks, within wander radius of spawn
      if (Math.random() < 1 / 12) {
        const dx = Math.floor(Math.random() * 3) - 1;
        const dy = Math.floor(Math.random() * 3) - 1;
        const nx = n.x + dx, ny = n.y + dy;
        if ((dx || dy) && cheb(nx, ny, n.spawnX, n.spawnY) <= n.wanderRadius) {
          tryStep(g, n, nx, ny);
        }
      }
    }
    if (before.x !== n.x || before.y !== n.y) {
      n.anim = 'walk'; n.animTick = g.tick;
    } else if (g.tick - n.animTick > 2 && n.anim !== 'idle' && n.anim !== 'attack') {
      n.anim = 'idle'; n.animTick = g.tick;
    }
  }
}

function tryStep(g: GameState, n: Npc, tx: number, ty: number): void {
  const dx = Math.sign(tx - n.x), dy = Math.sign(ty - n.y);
  // straighten to a single step
  const sx = n.x + dx, sy = n.y + dy;
  if (!g.col.canStep(n.x, n.y, sx, sy, n.z)) return;
  if (occupied(g, sx, sy, n.z, n.id)) return;
  n.px = n.x; n.py = n.y;
  n.x = sx; n.y = sy;
  face(n, sx + dx, sy + dy);
}

export function occupied(g: GameState, x: number, y: number, z: number, exceptId?: number): boolean {
  for (const n of g.npcs.values()) {
    if (!n.dead && n.z === z && n.x === x && n.y === y && n.id !== exceptId) return true;
  }
  for (const p of g.players.values()) {
    if (!p.dead && p.z === z && p.x === x && p.y === y && p.id !== exceptId) return true;
  }
  return false;
}

function respawnNpc(g: GameState, n: Npc): void {
  const def = g.data.npcs[n.type];
  n.dead = false;
  n.hp = def.stats.hitpoints;
  n.x = n.spawnX; n.y = n.spawnY; n.px = n.x; n.py = n.y;
  n.target = null; n.cooldown = 0;
  n.anim = 'idle'; n.animTick = g.tick;
  // nudge off blocked tile if needed
  if (g.col.blocked(n.x, n.y, n.z) || occupied(g, n.x, n.y, n.z, n.id)) {
    outer: for (let r = 1; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const nx = n.spawnX + dx, ny = n.spawnY + dy;
        if (!g.col.blocked(nx, ny, n.z) && !occupied(g, nx, ny, n.z, n.id)) {
          n.x = nx; n.y = ny; n.px = nx; n.py = ny;
          break outer;
        }
      }
    }
  }
}

// Guards near a thieving stall get angry.
export function alertGuardsNear(g: GameState, x: number, y: number, z: number, players: Player[], targetPlayerId: number): void {
  for (const n of g.npcs.values()) {
    if (n.dead || n.type !== 'guard' || n.z !== z) continue;
    if (cheb(n.x, n.y, x, y) <= 8) {
      n.target = targetPlayerId;
      n.guardAggroUntil = g.tick + 20;
      n.aggroUntil = g.tick + 20;
      n.overhead = 'Stop, thief!';
      n.overheadUntil = g.tick + 3;
    }
  }
}

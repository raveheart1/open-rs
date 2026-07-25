// Rasterizes declarative MapData (regions, water, walls, placements) into the
// per-tile grid used for collision + streaming.
import { MAP_SIZE, Z_LEVELS } from '../shared/constants.js';
import { TileFlag, type MapData, type ObjectDef } from '../shared/data.js';

export interface PlacedObject { id: string; x: number; y: number; z: number }
export interface NpcSpawn { id: string; x: number; y: number; z: number; wanderRadius?: number }

export interface BuiltMap {
  w: number; h: number;
  heights: number[];  // per z, w*h
  colors: number[];
  flags: number[];
  objects: PlacedObject[];
  npcSpawns: NpcSpawn[];
}

const idx = (x: number, y: number, z: number) => z * MAP_SIZE * MAP_SIZE + y * MAP_SIZE + x;

// Deterministic PRNG so the map is identical every boot.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NON_BLOCKING_KINDS = new Set(['ladder_up', 'ladder_down', 'decor']);
const NON_BLOCKING_RENDER = new Set(['fire', 'spot', 'ladder', 'fence']);

export function buildMap(maps: MapData[], objectDefs: Record<string, ObjectDef>): BuiltMap {
  const n = MAP_SIZE * MAP_SIZE * Z_LEVELS;
  const heights = new Array<number>(n).fill(1);
  const colors = new Array<number>(n).fill(0);
  const flags = new Array<number>(n).fill(0);
  const objects: PlacedObject[] = [];
  const npcSpawns: NpcSpawn[] = [];
  const rand = mulberry32(1337);

  for (let z = 0; z < Z_LEVELS; z++) {
    // z>0 defaults to solid void; rooms are carved by regions.
    if (z > 0) {
      for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) {
        flags[z * MAP_SIZE * MAP_SIZE + i] = TileFlag.Blocked;
        colors[z * MAP_SIZE * MAP_SIZE + i] = 6;
        heights[z * MAP_SIZE * MAP_SIZE + i] = 0;
      }
    }
    const md = maps[z];
    if (!md) continue;

    for (const region of md.regions) {
      for (let y = region.y1; y <= region.y2; y++) {
        for (let x = region.x1; x <= region.x2; x++) {
          if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) continue;
          const i = idx(x, y, z);
          colors[i] = region.color;
          heights[i] = region.height + (region.jitter ? Math.floor(rand() * (region.jitter + 1)) : 0);
          flags[i] = 0; // carve walkable
        }
      }
    }
    for (const wrect of md.water) {
      for (let y = wrect.y1; y <= wrect.y2; y++) {
        for (let x = wrect.x1; x <= wrect.x2; x++) {
          const i = idx(x, y, z);
          colors[i] = 8;
          heights[i] = 0;
          flags[i] = TileFlag.Blocked | TileFlag.Water;
        }
      }
    }
    for (const b of md.bridges ?? []) {
      for (let y = b.y1; y <= b.y2; y++) {
        for (let x = b.x1; x <= b.x2; x++) {
          const i = idx(x, y, z);
          colors[i] = 3;
          heights[i] = 1;
          flags[i] = TileFlag.Bridge;
        }
      }
    }
    for (const seg of md.walls) {
      const doors = new Set((seg.doors ?? []).map((d) => `${d.x},${d.y}`));
      if (seg.y1 === seg.y2) {
        // horizontal: wall on the NORTH edge of tiles (x, y1)
        const y = seg.y1;
        for (let x = Math.min(seg.x1, seg.x2); x <= Math.max(seg.x1, seg.x2); x++) {
          if (doors.has(`${x},${y}`)) continue;
          setEdge(flags, x, y, z, TileFlag.BlockN, TileFlag.WallN, TileFlag.BlockS, TileFlag.WallS, 0, -1);
        }
      } else if (seg.x1 === seg.x2) {
        // vertical: wall on the WEST edge of tiles (x1, y)
        const x = seg.x1;
        for (let y = Math.min(seg.y1, seg.y2); y <= Math.max(seg.y1, seg.y2); y++) {
          if (doors.has(`${x},${y}`)) continue;
          setEdge(flags, x, y, z, TileFlag.BlockW, TileFlag.WallW, TileFlag.BlockE, TileFlag.WallE, -1, 0);
        }
      }
    }
    for (const o of md.objects) {
      objects.push({ id: o.id, x: o.x, y: o.y, z });
      const def = objectDefs[o.id];
      if (!def) continue;
      const blocks = !NON_BLOCKING_KINDS.has(def.kind ?? '') && !NON_BLOCKING_RENDER.has(def.render.kind);
      if (blocks) flags[idx(o.x, o.y, z)] |= TileFlag.Blocked;
    }
    for (const s of md.npcs) npcSpawns.push({ id: s.id, x: s.x, y: s.y, z, wanderRadius: s.wanderRadius });
  }
  return { w: MAP_SIZE, h: MAP_SIZE, heights, colors, flags, objects, npcSpawns };
}

function setEdge(
  flags: number[], x: number, y: number, z: number,
  block: number, wall: number, oblock: number, owall: number, dx: number, dy: number,
) {
  flags[idx(x, y, z)] |= block | wall;
  const ox = x + dx, oy = y + dy;
  if (ox >= 0 && oy >= 0 && ox < MAP_SIZE && oy < MAP_SIZE) flags[idx(ox, oy, z)] |= oblock | owall;
}

export class Collision {
  constructor(public map: BuiltMap) {}

  private flagAt(x: number, y: number, z: number): number {
    if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return TileFlag.Blocked;
    return this.map.flags[idx(x, y, z)];
  }

  blocked(x: number, y: number, z: number): boolean {
    return (this.flagAt(x, y, z) & TileFlag.Blocked) !== 0;
  }

  // Can an entity step from (fx,fy) to (tx,ty) (cardinal or diagonal)?
  canStep(fx: number, fy: number, tx: number, ty: number, z: number): boolean {
    const dx = tx - fx, dy = ty - fy;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (dx === 0 && dy === 0)) return false;
    if (this.blocked(tx, ty, z)) return false;
    if (dx !== 0 && dy !== 0) return this.diagOk(fx, fy, tx, ty, z);
    return this.cardinalOk(fx, fy, tx, ty, z);
  }

  private diagOk(fx: number, fy: number, tx: number, ty: number, z: number): boolean {
    const dx = tx - fx, dy = ty - fy;
    if (!this.cardinalOk(fx, fy, fx + dx, fy, z)) return false;
    if (!this.cardinalOk(fx, fy, fx, fy + dy, z)) return false;
    if (!this.cardinalOk(fx + dx, fy, tx, ty, z)) return false;
    if (!this.cardinalOk(fx, fy + dy, tx, ty, z)) return false;
    return true;
  }

  private cardinalOk(fx: number, fy: number, tx: number, ty: number, z: number): boolean {
    if (this.blocked(tx, ty, z)) return false;
    const f = this.flagAt(fx, fy, z);
    const t = this.flagAt(tx, ty, z);
    if (ty < fy) return (f & TileFlag.BlockN) === 0 && (t & TileFlag.BlockS) === 0;
    if (ty > fy) return (f & TileFlag.BlockS) === 0 && (t & TileFlag.BlockN) === 0;
    if (tx > fx) return (f & TileFlag.BlockE) === 0 && (t & TileFlag.BlockW) === 0;
    if (tx < fx) return (f & TileFlag.BlockW) === 0 && (t & TileFlag.BlockE) === 0;
    return false;
  }
}

export { idx as tileIndex };

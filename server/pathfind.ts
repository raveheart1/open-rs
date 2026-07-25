// A* over the tile grid with edge flags and the diagonal rule.
import { MAP_SIZE } from '../shared/constants.js';
import type { Collision } from './mapbuilder.js';

export interface Point { x: number; y: number }

export function findPath(
  col: Collision, z: number,
  sx: number, sy: number, tx: number, ty: number,
  maxExpand = 20000,
): Point[] {
  if (sx === tx && sy === ty) return [];
  // If the exact target is blocked, aim for the best reachable neighbour.
  let goalX = tx, goalY = ty;
  if (col.blocked(tx, ty, z)) {
    let best: Point | null = null; let bestD = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = tx + dx, ny = ty + dy;
      if (col.blocked(nx, ny, z)) continue;
      const d = Math.abs(nx - sx) + Math.abs(ny - sy);
      if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
    }
    if (!best) return [];
    goalX = best.x; goalY = best.y;
  }

  const W = MAP_SIZE;
  const key = (x: number, y: number) => y * W + x;
  const open = new MinHeap();
  const gScore = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const h = (x: number, y: number) => Math.max(Math.abs(x - goalX), Math.abs(y - goalY));
  const start = key(sx, sy);
  gScore.set(start, 0);
  open.push(h(sx, sy), start);
  const closed = new Set<number>();
  let expanded = 0;

  while (open.size > 0 && expanded++ < maxExpand) {
    const cur = open.pop()!;
    if (closed.has(cur)) continue;
    closed.add(cur);
    const cx = cur % W, cy = Math.floor(cur / W);
    if (cx === goalX && cy === goalY) {
      const path: Point[] = [];
      let n = cur;
      while (n !== start) {
        path.push({ x: n % W, y: Math.floor(n / W) });
        n = cameFrom.get(n)!;
      }
      path.reverse();
      // If the real target was blocked, drop nothing — path ends beside it.
      return path;
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= MAP_SIZE) continue;
        if (!col.canStep(cx, cy, nx, ny, z)) continue;
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const ng = (gScore.get(cur) ?? Infinity) + (dx && dy ? 1.4 : 1);
        if (ng < (gScore.get(nk) ?? Infinity)) {
          gScore.set(nk, ng);
          cameFrom.set(nk, cur);
          open.push(ng + h(nx, ny), nk);
        }
      }
    }
  }
  return [];
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() { return this.keys.length; }
  push(k: number, v: number) {
    this.keys.push(k); this.vals.push(v);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this.swap(i, p); i = p;
    }
  }
  pop(): number | undefined {
    if (!this.keys.length) return undefined;
    const top = this.vals[0];
    const lk = this.keys.pop()!, lv = this.vals.pop()!;
    if (this.keys.length) {
      this.keys[0] = lk; this.vals[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.keys.length && this.keys[l] < this.keys[m]) m = l;
        if (r < this.keys.length && this.keys[r] < this.keys[m]) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number) {
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
    [this.vals[a], this.vals[b]] = [this.vals[b], this.vals[a]];
  }
}

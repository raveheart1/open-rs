// Terrain, water, walls and world objects. All geometry procedural,
// MeshBasicMaterial flat colors — the retro look is deliberate.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAP_SIZE, TILE_COLORS } from '../shared/constants.js';
import type { ObjectDef, RenderSpec } from '../shared/data.js';
import { S, objKey } from './state.js';

// Tile flag bits (mirror shared/data.ts TileFlag — kept literal to avoid
// const-enum + isolatedModules friction).
export const F = {
  Blocked: 1, BlockN: 2, BlockE: 4, BlockS: 8, BlockW: 16,
  WallN: 32, WallE: 64, WallS: 128, WallW: 256,
  Water: 512, Bridge: 1024,
} as const;

export function tileToWorldX(x: number): number {
  return x - MAP_SIZE / 2 + 0.5;
}
export function tileToWorldZ(y: number): number {
  return y - MAP_SIZE / 2 + 0.5;
}
export function worldToTileX(wx: number): number {
  return Math.floor(wx + MAP_SIZE / 2);
}
export function worldToTileY(wz: number): number {
  return Math.floor(wz + MAP_SIZE / 2);
}

const matCache = new Map<string, THREE.MeshBasicMaterial>();
export function mat(color: string): THREE.MeshBasicMaterial {
  let m = matCache.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color });
    matCache.set(color, m);
  }
  return m;
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = THREE.MathUtils.clamp(((n >> 16) & 255) + amt, 0, 255);
  const g = THREE.MathUtils.clamp(((n >> 8) & 255) + amt, 0, 255);
  const b = THREE.MathUtils.clamp((n & 255) + amt, 0, 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function makeWaterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a5a8a';
  g.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 260; i++) {
    const x = Math.floor(Math.random() * 64);
    const y = Math.floor(Math.random() * 64);
    g.fillStyle = Math.random() < 0.5 ? '#33517d' : '#42649a';
    g.fillRect(x, y, Math.random() < 0.3 ? 2 : 1, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(MAP_SIZE / 4, MAP_SIZE / 4);
  return tex;
}

interface FireAnim { meshes: THREE.Mesh[]; seed: number }
interface SpotAnim { meshes: THREE.Mesh[]; seed: number }

export class World {
  group = new THREE.Group();
  terrain: THREE.Mesh | null = null;
  water: THREE.Mesh | null = null;
  walls: THREE.Group | null = null;
  objGroup = new THREE.Group();
  z = -1;
  private waterTex: THREE.CanvasTexture;
  private objMeshes = new Map<string, { def: ObjectDef; group: THREE.Group; state: string }>();
  private fires: FireAnim[] = [];
  private spots: SpotAnim[] = [];

  constructor() {
    this.group.add(this.objGroup);
    this.waterTex = makeWaterTexture();
  }

  private tileIdx(x: number, y: number, z: number): number {
    const wh = MAP_SIZE * MAP_SIZE;
    return z * wh + y * MAP_SIZE + x;
  }

  flagAt(x: number, y: number, z: number): number {
    if (!S.map || x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return F.Blocked;
    return S.map.flags[this.tileIdx(x, y, z)] ?? 0;
  }

  heightAt(x: number, y: number, z: number): number {
    if (!S.map || x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return 0;
    return S.map.heights[this.tileIdx(x, y, z)] ?? 0;
  }

  /** Smoothed ground height at world coords (for camera clamp + entity y). */
  groundHeightAt(wx: number, wz: number): number {
    const tx = wx + MAP_SIZE / 2 - 0.5;
    const ty = wz + MAP_SIZE / 2 - 0.5;
    const x0 = Math.floor(tx);
    const y0 = Math.floor(ty);
    const fx = tx - x0;
    const fy = ty - y0;
    const h = (x: number, y: number) => this.cornerHeight(x, y, this.z);
    const h00 = h(x0, y0);
    const h10 = h(x0 + 1, y0);
    const h01 = h(x0, y0 + 1);
    const h11 = h(x0 + 1, y0 + 1);
    return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  }

  private cornerHeight(cx: number, cy: number, z: number): number {
    // average of the up-to-4 tiles touching this corner
    let sum = 0;
    let n = 0;
    for (let dy = -1; dy <= 0; dy++) {
      for (let dx = -1; dx <= 0; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) continue;
        sum += this.heightAt(x, y, z);
        n++;
      }
    }
    return n ? sum / n : 0;
  }

  /** (Re)build terrain, water, walls and static objects for a z-level. */
  build(z: number): void {
    if (!S.map || z === this.z) return;
    this.z = z;
    if (this.terrain) {
      this.group.remove(this.terrain);
      this.terrain.geometry.dispose();
      this.terrain = null;
    }
    if (this.water) {
      this.group.remove(this.water);
      this.water = null;
    }
    if (this.walls) {
      this.group.remove(this.walls);
      this.walls = null;
    }
    this.buildTerrain(z);
    this.buildWalls(z);
    this.buildObjects(z);
  }

  private buildTerrain(z: number): void {
    const positions: number[] = [];
    const colors: number[] = [];
    const col = new THREE.Color();
    let waterSum = 0;
    let waterN = 0;
    const half = MAP_SIZE / 2;

    for (let y = 0; y < MAP_SIZE; y++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = this.tileIdx(x, y, z);
        const flags = S.map!.flags[idx];
        const h = this.heightAt(x, y, z);
        if ((flags & F.Water) !== 0 && (flags & F.Bridge) === 0) {
          waterSum += h;
          waterN++;
          continue; // water tiles: no terrain, covered by the water plane
        }
        const ci = S.map!.colors[idx] % TILE_COLORS.length;
        col.set(TILE_COLORS[ci]);
        // per-tile brightness jitter, deterministic per tile
        const jitter = (((x * 73856093) ^ (y * 19349663)) % 16) / 100 - 0.075;
        const hshade = THREE.MathUtils.clamp(h * 0.03, -0.08, 0.12);
        const mul = 1 + jitter + hshade;
        const r = Math.min(1, col.r * mul);
        const g2 = Math.min(1, col.g * mul);
        const b = Math.min(1, col.b * mul);
        const x0 = x - half;
        const z0 = y - half;
        const h00 = this.cornerHeight(x, y, z);
        const h10 = this.cornerHeight(x + 1, y, z);
        const h01 = this.cornerHeight(x, y + 1, z);
        const h11 = this.cornerHeight(x + 1, y + 1, z);
        // two triangles (CCW from above): (0,0)(0,1)(1,0) and (1,0)(0,1)(1,1)
        positions.push(
          x0, h00, z0, x0, h01, z0 + 1, x0 + 1, h10, z0,
          x0 + 1, h10, z0, x0, h01, z0 + 1, x0 + 1, h11, z0 + 1,
        );
        for (let v = 0; v < 6; v++) colors.push(r, g2, b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true }));
    m.userData.pick = { kind: 'terrain' };
    this.terrain = m;
    this.group.add(m);

    // water plane
    const waterY = waterN > 0 ? waterSum / waterN + 0.12 : -100;
    const wgeo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE);
    wgeo.rotateX(-Math.PI / 2);
    const wmat = new THREE.MeshBasicMaterial({
      map: this.waterTex, transparent: true, opacity: 0.9, color: '#ffffff',
    });
    const w = new THREE.Mesh(wgeo, wmat);
    w.position.set(0, waterY, 0);
    this.water = w;
    this.group.add(w);
  }

  private buildWalls(z: number): void {
    const half = MAP_SIZE / 2;
    const bodyGeos: THREE.BoxGeometry[] = [];
    const trimGeos: THREE.BoxGeometry[] = [];
    const wallH = 1.2;
    const t = 0.14;
    for (let y = 0; y < MAP_SIZE; y++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const flags = S.map!.flags[this.tileIdx(x, y, z)];
        if ((flags & (F.WallN | F.WallE | F.WallS | F.WallW)) === 0) continue;
        const cx = tileToWorldX(x);
        const cz = tileToWorldZ(y);
        const gy = this.heightAt(x, y, z);
        const add = (horizontal: boolean, ox: number, oz: number) => {
          const len = 1 + t;
          const w = horizontal ? len : t;
          const d = horizontal ? t : len;
          const body = new THREE.BoxGeometry(w, wallH, d);
          body.translate(cx + ox, gy + wallH / 2, cz + oz);
          bodyGeos.push(body);
          const trim = new THREE.BoxGeometry(horizontal ? len : t * 1.3, 0.12, horizontal ? t * 1.3 : len);
          trim.translate(cx + ox, gy + wallH + 0.06, cz + oz);
          trimGeos.push(trim);
        };
        if (flags & F.WallN) add(true, 0, -0.5);
        if (flags & F.WallS) add(true, 0, 0.5);
        if (flags & F.WallW) add(false, -0.5, 0);
        if (flags & F.WallE) add(false, 0.5, 0);
      }
    }
    const grp = new THREE.Group();
    if (bodyGeos.length) {
      grp.add(new THREE.Mesh(mergeGeometries(bodyGeos)!, mat('#7a6a55')));
      for (const g of bodyGeos) g.dispose();
    }
    if (trimGeos.length) {
      grp.add(new THREE.Mesh(mergeGeometries(trimGeos)!, mat('#544839')));
      for (const g of trimGeos) g.dispose();
    }
    this.walls = grp;
    this.group.add(grp);
  }

  // ---------------- objects ----------------
  private buildObjects(z: number): void {
    this.objGroup.clear();
    this.objMeshes.clear();
    this.fires = [];
    this.spots = [];
    for (const o of S.staticObjects) {
      if (o.z !== z) continue;
      const def = S.objectDefs[o.id];
      if (!def) continue;
      const state = S.objectStates.get(objKey(o.x, o.y, o.z))?.state ?? 'normal';
      this.spawnObject(o.id, o.x, o.y, o.z, def, state);
    }
  }

  private spawnObject(id: string, x: number, y: number, z: number, def: ObjectDef, state: string): void {
    const key = objKey(x, y, z);
    const old = this.objMeshes.get(key);
    if (old) this.objGroup.remove(old.group);
    const group = buildObjectMesh(def.render, state, this.fires, this.spots);
    const gy = this.groundHeightAt(tileToWorldX(x), tileToWorldZ(y));
    group.position.set(tileToWorldX(x), gy, tileToWorldZ(y));
    group.userData.pick = { kind: 'object', x, y, id };
    this.objGroup.add(group);
    this.objMeshes.set(key, { def, group, state });
  }

  /** Apply non-default object states from tick.objs (fires, depleted...). */
  syncObjectStates(): void {
    if (this.z < 0) return;
    // update existing tracked objects
    for (const [key, entry] of [...this.objMeshes.entries()]) {
      const st = S.objectStates.get(key)?.state ?? 'normal';
      if (st !== entry.state) {
        const [x, y, z] = key.split(',').map(Number);
        this.spawnObject(this.findStaticId(x, y, z) ?? '', x, y, z, entry.def, st);
      }
    }
    // objects with state that are not in the static list (e.g. fires)
    for (const [key, ov] of S.objectStates) {
      if (this.objMeshes.has(key)) continue;
      if (ov.z !== this.z) continue;
      const def = S.objectDefs[ov.id];
      if (!def) continue;
      this.spawnObject(ov.id, ov.x, ov.y, ov.z, def, ov.state);
    }
    // remove state-spawned objects whose state disappeared
    for (const [key, entry] of [...this.objMeshes.entries()]) {
      const [x, y, z] = key.split(',').map(Number);
      const isStatic = S.staticObjects.some((o) => o.x === x && o.y === y && o.z === z);
      if (!isStatic && !S.objectStates.has(key)) {
        this.objGroup.remove(entry.group);
        this.objMeshes.delete(key);
      }
    }
  }

  private findStaticId(x: number, y: number, z: number): string | null {
    const o = S.staticObjects.find((o2) => o2.x === x && o2.y === y && o2.z === z);
    return o ? o.id : null;
  }

  update(dt: number, time: number): void {
    void dt;
    // scroll water UVs
    this.waterTex.offset.x = (time * 0.008) % 1;
    this.waterTex.offset.y = (time * 0.005) % 1;
    // flicker fires
    for (const f of this.fires) {
      for (let i = 0; i < f.meshes.length; i++) {
        const m = f.meshes[i];
        const ph = time * 11 + f.seed + i * 1.7;
        const s = 0.75 + Math.sin(ph) * 0.18 + Math.sin(ph * 2.3) * 0.07;
        m.scale.set(s, 0.8 + Math.sin(ph * 1.3) * 0.25, s);
        m.visible = Math.sin(ph * 0.9 + i) > -0.85;
      }
    }
    // bob fishing spot sparkles
    for (const sp of this.spots) {
      for (let i = 0; i < sp.meshes.length; i++) {
        const m = sp.meshes[i];
        m.position.y = 0.1 + Math.sin(time * 2.4 + sp.seed + i * 2.1) * 0.08;
        (m.material as THREE.MeshBasicMaterial).opacity = 0.5 + Math.sin(time * 3 + i * 1.3) * 0.4;
      }
    }
  }
}

// ---------------- object mesh factory ----------------
function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  return m;
}

function cyl(rTop: number, rBot: number, h: number, color: string, x = 0, y = 0, z = 0, seg = 6): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat(color));
  m.position.set(x, y, z);
  return m;
}

function cone(r: number, h: number, color: string, x = 0, y = 0, z = 0, seg = 6): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat(color));
  m.position.set(x, y, z);
  return m;
}

function ico(r: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), mat(color));
  m.position.set(x, y, z);
  return m;
}

function makeFire(scale: number, fires: FireAnim[]): THREE.Group {
  const g = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  const c1 = cone(0.16 * scale, 0.55 * scale, '#e8a030', 0, 0.3 * scale, 0, 5);
  const c2 = cone(0.11 * scale, 0.4 * scale, '#f0d040', 0.05 * scale, 0.28 * scale, 0.04 * scale, 5);
  const c3 = cone(0.09 * scale, 0.34 * scale, '#c05018', -0.06 * scale, 0.26 * scale, -0.03 * scale, 5);
  meshes.push(c1, c2, c3);
  for (const m of meshes) g.add(m);
  g.add(box(0.3 * scale, 0.08 * scale, 0.3 * scale, '#3a2a1a', 0, 0.04 * scale, 0));
  fires.push({ meshes, seed: Math.random() * 10 });
  return g;
}

/** Build the mesh group for one object. `state` swaps depleted looks. */
export function buildObjectMesh(
  render: RenderSpec,
  state: string,
  fires: FireAnim[] = [],
  spots: SpotAnim[] = [],
): THREE.Group {
  const g = new THREE.Group();
  const sc = render.scale ?? 1;
  const c1 = render.c1;
  const c2 = render.c2 ?? shade(c1, -30);
  const c3 = render.c3 ?? shade(c1, 30);
  const depleted = state === 'depleted';

  switch (render.kind) {
    case 'tree': {
      if (depleted) {
        g.add(cyl(0.14 * sc, 0.2 * sc, 0.3 * sc, c2, 0, 0.15 * sc, 0));
        break;
      }
      g.add(cyl(0.1 * sc, 0.16 * sc, 1.0 * sc, c2, 0, 0.5 * sc, 0));
      g.add(ico(0.55 * sc, c1, 0, 1.3 * sc, 0));
      g.add(ico(0.38 * sc, c3, 0.15 * sc, 1.7 * sc, 0.1 * sc));
      break;
    }
    case 'stump':
      g.add(cyl(0.14 * sc, 0.22 * sc, 0.32 * sc, c1, 0, 0.16 * sc, 0));
      break;
    case 'rock': {
      const tint = depleted ? '#8a8a8a' : c1;
      const d1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32 * sc, 0), mat(tint));
      d1.position.set(0, 0.24 * sc, 0);
      d1.rotation.set(0.4, 0.8, 0.2);
      const d2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.2 * sc, 0), mat(depleted ? '#777777' : c2));
      d2.position.set(0.28 * sc, 0.15 * sc, 0.12 * sc);
      d2.rotation.set(1.1, 0.3, 0.6);
      g.add(d1, d2);
      if (!depleted) g.add(box(0.1 * sc, 0.06 * sc, 0.1 * sc, c3, 0.1 * sc, 0.45 * sc, 0.05 * sc));
      break;
    }
    case 'spot': {
      // fishing spot: bobbing sparkles above water
      const meshes: THREE.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(0.12, 0.12),
          new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
        );
        m.position.set(Math.cos(i * 2.1) * 0.25, 0.1, Math.sin(i * 2.1) * 0.25);
        m.rotation.x = -Math.PI / 2 + 0.4;
        meshes.push(m);
        g.add(m);
      }
      spots.push({ meshes, seed: Math.random() * 10 });
      break;
    }
    case 'furnace':
      g.add(box(0.9 * sc, 0.9 * sc, 0.9 * sc, c1, 0, 0.45 * sc, 0));
      g.add(box(0.5 * sc, 0.35 * sc, 0.1, '#2a1a10', 0, 0.35 * sc, 0.46 * sc));
      g.add(cyl(0.12 * sc, 0.16 * sc, 0.5 * sc, c2, 0.25 * sc, 1.1 * sc, -0.2 * sc));
      g.add(box(0.3 * sc, 0.08 * sc, 0.06, '#e8a030', 0, 0.3 * sc, 0.47 * sc));
      break;
    case 'anvil':
      g.add(box(0.5 * sc, 0.18 * sc, 0.4 * sc, c2, 0, 0.09 * sc, 0));
      g.add(box(0.7 * sc, 0.22 * sc, 0.3 * sc, c1, 0, 0.3 * sc, 0));
      g.add(box(0.25 * sc, 0.14 * sc, 0.24 * sc, c1, 0.42 * sc, 0.32 * sc, 0));
      break;
    case 'range':
      g.add(box(0.9 * sc, 0.7 * sc, 0.8 * sc, c1, 0, 0.35 * sc, 0));
      g.add(box(0.6 * sc, 0.08 * sc, 0.5 * sc, '#1a1a1a', 0, 0.74 * sc, 0));
      g.add(box(0.4 * sc, 0.25 * sc, 0.08, '#2a1a10', 0, 0.3 * sc, 0.41 * sc));
      break;
    case 'altar':
      g.add(box(0.9 * sc, 0.35 * sc, 0.7 * sc, c2, 0, 0.17 * sc, 0));
      g.add(box(0.7 * sc, 0.3 * sc, 0.5 * sc, c1, 0, 0.5 * sc, 0));
      g.add(box(0.2 * sc, 0.25 * sc, 0.2 * sc, c3, 0, 0.75 * sc, 0));
      break;
    case 'bank':
    case 'counter':
      g.add(box(1.0 * sc, 0.5 * sc, 0.5 * sc, c1, 0, 0.25 * sc, 0));
      g.add(box(1.0 * sc, 0.08 * sc, 0.6 * sc, c2, 0, 0.54 * sc, 0));
      break;
    case 'ladder':
      g.add(box(0.06, 1.6 * sc, 0.06, c1, -0.2, 0.8 * sc, 0));
      g.add(box(0.06, 1.6 * sc, 0.06, c1, 0.2, 0.8 * sc, 0));
      for (let i = 0; i < 5; i++) g.add(box(0.46, 0.05, 0.05, c2, 0, 0.25 * sc + i * 0.3 * sc, 0));
      break;
    case 'stall':
      g.add(box(1.0 * sc, 0.55 * sc, 0.7 * sc, c1, 0, 0.27 * sc, 0));
      g.add(box(1.1 * sc, 0.06 * sc, 0.8 * sc, c2, 0, 0.58 * sc, 0));
      g.add(box(0.06, 1.0 * sc, 0.06, c2, -0.45 * sc, 0.5 * sc, -0.3 * sc));
      g.add(box(0.06, 1.0 * sc, 0.06, c2, 0.45 * sc, 0.5 * sc, -0.3 * sc));
      g.add(box(1.1 * sc, 0.08 * sc, 0.85 * sc, c3, 0, 1.0 * sc, 0));
      break;
    case 'table':
      g.add(box(0.9 * sc, 0.07 * sc, 0.6 * sc, c1, 0, 0.5 * sc, 0));
      g.add(box(0.08, 0.5 * sc, 0.08, c2, -0.35 * sc, 0.25 * sc, -0.2 * sc));
      g.add(box(0.08, 0.5 * sc, 0.08, c2, 0.35 * sc, 0.25 * sc, -0.2 * sc));
      g.add(box(0.08, 0.5 * sc, 0.08, c2, -0.35 * sc, 0.25 * sc, 0.2 * sc));
      g.add(box(0.08, 0.5 * sc, 0.08, c2, 0.35 * sc, 0.25 * sc, 0.2 * sc));
      break;
    case 'crate':
      g.add(box(0.55 * sc, 0.55 * sc, 0.55 * sc, c1, 0, 0.28 * sc, 0));
      g.add(box(0.58 * sc, 0.06 * sc, 0.58 * sc, c2, 0, 0.3 * sc, 0));
      break;
    case 'barrel':
      g.add(cyl(0.24 * sc, 0.28 * sc, 0.6 * sc, c1, 0, 0.3 * sc, 0, 8));
      g.add(cyl(0.29 * sc, 0.29 * sc, 0.06 * sc, c2, 0, 0.2 * sc, 0, 8));
      g.add(cyl(0.29 * sc, 0.29 * sc, 0.06 * sc, c2, 0, 0.45 * sc, 0, 8));
      break;
    case 'fire':
      g.add(makeFire(sc, fires));
      break;
    case 'building':
      g.add(box(1.0 * sc, 1.0 * sc, 1.0 * sc, c1, 0, 0.5 * sc, 0));
      g.add(cone(0.8 * sc, 0.5 * sc, c2, 0, 1.25 * sc, 0, 4));
      break;
    case 'fence':
      g.add(box(0.08, 0.5 * sc, 0.08, c1, -0.35, 0.25 * sc, 0));
      g.add(box(0.08, 0.5 * sc, 0.08, c1, 0.35, 0.25 * sc, 0));
      g.add(box(0.9, 0.08, 0.05, c2, 0, 0.38 * sc, 0));
      break;
    case 'decor':
    default:
      g.add(box(0.4 * sc, 0.4 * sc, 0.4 * sc, c1, 0, 0.2 * sc, 0));
      break;
  }
  if (state === 'burning') g.add(makeFire(sc, fires));
  return g;
}

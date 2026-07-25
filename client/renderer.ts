// three.js scene: entity rigs with tick interpolation, hitsplats, HP bars,
// overhead text, click markers, ground items, picking, level-up fireworks.
import * as THREE from 'three';
import { TICK_MS } from '../shared/constants.js';
import type { EntityView, HitSplat, TickUpdate } from '../shared/types.js';
import { S } from './state.js';
import { GameCamera } from './camera.js';
import { World, tileToWorldX, tileToWorldZ, worldToTileX, worldToTileY, mat } from './world.js';
import { makeRigFor, animateRig, type Rig } from './characters.js';
import { renderIcon } from './icons.js';
import { drawText, makeTextCanvas, textWidth } from './font.js';
import { sfx } from './audio.js';

export type Pick =
  | { kind: 'entity'; id: number }
  | { kind: 'object'; x: number; y: number; id: string }
  | { kind: 'ground'; uid: number }
  | { kind: 'tile'; x: number; y: number };

interface EntInst {
  id: number;
  rig: Rig;
  view: EntityView;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  lerpStart: number;
  anim: string;
  animTick: number;
  animStart: number;
  yaw: number;
  targetYaw: number;
  phase: number;
  hpBar: THREE.Sprite;
  hpBarCtx: CanvasRenderingContext2D;
  hpFrac: number;
  hpUntil: number;
  overhead: THREE.Sprite | null;
  overheadText: string;
  overheadUntil: number;
}

interface Sprite2 {
  sprite: THREE.Sprite;
  born: number;
  life: number;
  rise: number;
  baseY: number;
}

interface Marker {
  group: THREE.Group;
  born: number;
}

interface Flash {
  mesh: THREE.Mesh;
  born: number;
}

const HP_W = 40;
const HP_H = 8;

export class GameRenderer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  cam: GameCamera;
  world: World;
  private entGroup = new THREE.Group();
  private groundGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private ents = new Map<number, EntInst>();
  private groundMeshes = new Map<number, THREE.Group>();
  private splats: Sprite2[] = [];
  private overheads: Sprite2[] = [];
  private markers: Marker[] = [];
  private flashes: Flash[] = [];
  private fireworks: { points: THREE.Points; vel: Float32Array; born: number }[] = [];
  private raycaster = new THREE.Raycaster();

  constructor(canvas: HTMLCanvasElement, width: number, height: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    this.renderer.setSize(width, height, false);
    this.renderer.setPixelRatio(1);
    this.renderer.toneMapping = THREE.LinearToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#202018');
    this.cam = new GameCamera(width / height);
    this.world = new World();
    this.scene.add(this.world.group);
    this.scene.add(this.entGroup);
    this.scene.add(this.groundGroup);
    this.scene.add(this.fxGroup);
    this.cam.groundHeightAt = (wx, wz) => this.world.groundHeightAt(wx, wz);
  }

  setBrightness(v: number): void {
    this.renderer.toneMappingExposure = 0.4 + v * 1.2;
  }

  // ---------------- entity lifecycle ----------------
  private makeInst(view: EntityView, now: number): EntInst {
    const rig = makeRigFor(view.kind, view.type, view.appearance, 1);
    const wx = tileToWorldX(view.x);
    const wz = tileToWorldZ(view.y);
    rig.group.position.set(wx, this.world.groundHeightAt(wx, wz), wz);
    // invisible hit proxy (fat cylinder around the body)
    const size = view.kind === 'npc' ? (S.npcDefs[view.type]?.size ?? 1) : 1;
    const proxy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4 * size, 0.4 * size, 1.8 * size, 6),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    proxy.position.y = 0.9 * size;
    proxy.userData.pick = { kind: 'entity', id: view.id };
    rig.group.add(proxy);

    // HP bar sprite
    const barCanvas = document.createElement('canvas');
    barCanvas.width = HP_W;
    barCanvas.height = HP_H;
    const hpBarCtx = barCanvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(barCanvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    const hpBar = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    hpBar.scale.set(0.7, 0.14, 1);
    hpBar.visible = false;
    this.scene.add(hpBar);

    this.entGroup.add(rig.group);
    return {
      id: view.id, rig, view,
      fromX: wx, fromZ: wz, toX: wx, toZ: wz, lerpStart: now,
      anim: view.anim, animTick: view.animTick, animStart: now,
      yaw: 0, targetYaw: 0, phase: 0,
      hpBar, hpBarCtx, hpFrac: 1, hpUntil: 0,
      overhead: null, overheadText: '', overheadUntil: 0,
    };
  }

  onTick(tick: TickUpdate, now: number): void {
    const seen = new Set<number>();
    const all: EntityView[] = [tick.you, ...tick.ents];
    for (const view of all) {
      if (view.z !== tick.you.z) continue;
      seen.add(view.id);
      let inst = this.ents.get(view.id);
      const wx = tileToWorldX(view.x);
      const wz = tileToWorldZ(view.y);
      if (!inst) {
        inst = this.makeInst(view, now);
        inst.yaw = inst.targetYaw = (view.dir ?? 0) * (Math.PI / 4);
        this.ents.set(view.id, inst);
      } else {
        const teleported = Math.abs(view.x - inst.view.x) + Math.abs(view.y - inst.view.y) > 6;
        if (teleported) {
          inst.rig.group.position.x = wx;
          inst.rig.group.position.z = wz;
        }
        inst.fromX = inst.rig.group.position.x;
        inst.fromZ = inst.rig.group.position.z;
        inst.toX = wx;
        inst.toZ = wz;
        inst.lerpStart = now;
      }
      if (view.anim !== inst.anim || view.animTick !== inst.animTick) {
        if (view.anim === 'attack' && inst.anim !== 'attack') this.spawnFlash(inst);
        inst.anim = view.anim;
        inst.animTick = view.animTick;
        inst.animStart = now;
      }
      inst.view = view;
    }
    // remove gone entities
    for (const [id, inst] of [...this.ents]) {
      if (!seen.has(id)) {
        this.entGroup.remove(inst.rig.group);
        this.scene.remove(inst.hpBar);
        if (inst.overhead) this.scene.remove(inst.overhead);
        this.ents.delete(id);
      }
    }
    // splats
    for (const sp of tick.splats) this.spawnSplat(sp, now);
    // ground items
    this.syncGround(tick);
    // object states
    this.world.syncObjectStates();
  }

  /** Player world position (for camera follow). */
  playerPos(): { x: number; z: number } | null {
    if (!S.you) return null;
    const inst = this.ents.get(S.you.id);
    if (!inst) return null;
    return { x: inst.rig.group.position.x, z: inst.rig.group.position.z };
  }

  // ---------------- ground items ----------------
  private syncGround(tick: TickUpdate): void {
    const seen = new Set<number>();
    for (const g of tick.ground) {
      if (g.z !== tick.you.z) continue;
      seen.add(g.uid);
      if (this.groundMeshes.has(g.uid)) continue;
      const def = S.itemDefs[g.id];
      const grp = new THREE.Group();
      const color = def?.color ?? '#c0a060';
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.26), mat(color));
      base.position.y = 0.045;
      grp.add(base);
      if (g.qty > 1) {
        const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.26), mat(color));
        b2.position.set(0.08, 0.115, -0.06);
        grp.add(b2);
      }
      if (def) {
        const tex = new THREE.CanvasTexture(renderIcon(def.icon, 32, `g:${g.id}`));
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
        spr.scale.set(0.34, 0.34, 1);
        spr.position.y = 0.3;
        grp.add(spr);
      }
      const wx = tileToWorldX(g.x);
      const wz = tileToWorldZ(g.y);
      grp.position.set(wx, this.world.groundHeightAt(wx, wz), wz);
      grp.userData.pick = { kind: 'ground', uid: g.uid };
      this.groundGroup.add(grp);
      this.groundMeshes.set(g.uid, grp);
    }
    for (const [uid, grp] of [...this.groundMeshes]) {
      if (!seen.has(uid)) {
        this.groundGroup.remove(grp);
        this.groundMeshes.delete(uid);
      }
    }
  }

  // ---------------- splats / markers / flashes ----------------
  private spawnSplat(sp: HitSplat, now: number): void {
    const inst = this.ents.get(sp.target);
    if (!inst) return;
    const label = sp.kind === 'miss' ? '0' : String(sp.amount);
    const color = sp.kind === 'damage' ? '#c02010' : sp.kind === 'miss' ? '#2060c0' : sp.kind === 'heal' ? '#20a030' : '#608020';
    const tw = textWidth(label, 1);
    const w = Math.max(30, tw + 14);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = 22;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000000';
    g.beginPath();
    g.ellipse(w / 2 - 6, 12, 9, 7, 0, 0, Math.PI * 2);
    g.ellipse(w / 2 + 6, 12, 9, 7, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(w / 2 - 6, 11, 9, 7, 0, 0, Math.PI * 2);
    g.ellipse(w / 2 + 6, 11, 9, 7, 0, 0, Math.PI * 2);
    g.fill();
    // pixel-font number, centered
    drawText(g, Math.round((w - tw) / 2), 7, label, '#ffffff', 1, true);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    spr.scale.set(w * 0.024, 22 * 0.024, 1);
    const size = inst.view.kind === 'npc' ? (S.npcDefs[inst.view.type]?.size ?? 1) : 1;
    spr.position.copy(inst.rig.group.position);
    spr.position.y += 1.7 * size;
    this.scene.add(spr);
    this.splats.push({ sprite: spr, born: now, life: 1.2, rise: 0.7, baseY: spr.position.y });
    // show + refresh hp bar
    inst.hpFrac = inst.view.hpMax > 0 ? inst.view.hp / inst.view.hpMax : 0;
    inst.hpUntil = now + 3;
    this.drawHpBar(inst);
    sfx(sp.kind === 'miss' ? 'miss' : 'thock');
  }

  private drawHpBar(inst: EntInst): void {
    const g = inst.hpBarCtx;
    g.clearRect(0, 0, HP_W, HP_H);
    g.fillStyle = '#000000';
    g.fillRect(0, 0, HP_W, HP_H);
    g.fillStyle = '#a01818';
    g.fillRect(1, 1, HP_W - 2, HP_H - 2);
    g.fillStyle = '#18a018';
    g.fillRect(1, 1, Math.round((HP_W - 2) * Math.max(0, Math.min(1, inst.hpFrac))), HP_H - 2);
    (inst.hpBar.material.map as THREE.CanvasTexture).needsUpdate = true;
  }

  addClickMarker(wx: number, wz: number, red: boolean): void {
    const grp = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: red ? '#d02010' : '#e8d020', transparent: true, side: THREE.DoubleSide });
    for (const rot of [Math.PI / 4, -Math.PI / 4]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.09), m);
      p.rotation.x = -Math.PI / 2;
      p.rotation.z = rot;
      grp.add(p);
    }
    grp.position.set(wx, this.world.groundHeightAt(wx, wz) + 0.06, wz);
    this.fxGroup.add(grp);
    this.markers.push({ group: grp, born: this.nowSec() });
  }

  private spawnFlash(inst: EntInst): void {
    // brief muzzle flash quad on the attacker (ranged/magic feel)
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.5, 0.5),
      new THREE.MeshBasicMaterial({ color: '#fff0a0', transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    mesh.position.copy(inst.rig.group.position);
    mesh.position.y += 1.2;
    mesh.rotation.x = -Math.PI / 4;
    this.fxGroup.add(mesh);
    this.flashes.push({ mesh, born: this.nowSec() });
  }

  spawnFireworks(): void {
    const p = this.playerPos();
    if (!p) return;
    const n = 60;
    const pos = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const palette = ['#ff4040', '#40ff60', '#4080ff', '#ffff40', '#ff60ff'];
    const gy = this.world.groundHeightAt(p.x, p.z);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = gy + 1.2;
      pos[i * 3 + 2] = p.z;
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 2.6 + 1.2;
      const out = Math.random() * 1.8;
      vel[i * 3] = Math.cos(a) * out;
      vel[i * 3 + 1] = up;
      vel[i * 3 + 2] = Math.sin(a) * out;
      const c = new THREE.Color(palette[i % palette.length]);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.12, vertexColors: true, transparent: true }));
    this.fxGroup.add(points);
    this.fireworks.push({ points, vel, born: this.nowSec() });
    sfx('levelup');
  }

  // ---------------- overhead text ----------------
  private syncOverhead(inst: EntInst, now: number): void {
    const text = inst.view.overhead ?? '';
    if (text && text !== inst.overheadText) {
      inst.overheadText = text;
      inst.overheadUntil = now + 2;
      if (inst.overhead) {
        this.scene.remove(inst.overhead);
        inst.overhead = null;
      }
      const c = makeTextCanvas(text, '#f0f040', 1);
      const tex = new THREE.CanvasTexture(c);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
      spr.scale.set(c.width * 0.022, c.height * 0.022, 1);
      inst.overhead = spr;
      this.scene.add(spr);
    }
  }

  // ---------------- per-frame update ----------------
  private nowSec(): number {
    return performance.now() / 1000;
  }

  update(dt: number): void {
    const now = this.nowSec();
    const tickS = TICK_MS / 1000;
    for (const inst of this.ents.values()) {
      const alpha = Math.min(1, (now - inst.lerpStart) / tickS);
      const px = inst.fromX + (inst.toX - inst.fromX) * alpha;
      const pz = inst.fromZ + (inst.toZ - inst.fromZ) * alpha;
      const moved = Math.hypot(px - inst.rig.group.position.x, pz - inst.rig.group.position.z);
      inst.phase += moved;
      if (moved > 0.001) {
        inst.targetYaw = Math.atan2(px - inst.rig.group.position.x, pz - inst.rig.group.position.z);
      }
      // shortest-arc yaw lerp
      let dy = inst.targetYaw - inst.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      inst.yaw += dy * Math.min(1, dt * 12);
      if (inst.anim !== 'emote:dance') inst.rig.group.rotation.y = inst.yaw;
      inst.rig.baseY = this.world.groundHeightAt(px, pz);
      inst.rig.group.position.x = px;
      inst.rig.group.position.z = pz;
      animateRig(inst.rig, inst.anim, now, inst.animStart, inst.phase);

      // hp bar
      const frac = inst.view.hpMax > 0 ? inst.view.hp / inst.view.hpMax : 0;
      if (frac !== inst.hpFrac) {
        inst.hpFrac = frac;
        this.drawHpBar(inst);
      }
      const showHp = (inst.view.inCombat || now < inst.hpUntil) && !inst.view.dead;
      inst.hpBar.visible = showHp;
      if (showHp) {
        inst.hpBar.position.copy(inst.rig.group.position);
        inst.hpBar.position.y += 1.95;
      }
      // overhead
      this.syncOverhead(inst, now);
      if (inst.overhead) {
        inst.overhead.visible = now < inst.overheadUntil;
        inst.overhead.position.copy(inst.rig.group.position);
        inst.overhead.position.y += 2.15;
      }
    }

    // splats rise + fade
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      const age = now - s.born;
      if (age > s.life) {
        this.scene.remove(s.sprite);
        this.splats.splice(i, 1);
        continue;
      }
      s.sprite.position.y = s.baseY + (age / s.life) * s.rise;
      (s.sprite.material as THREE.SpriteMaterial).opacity = age < s.life * 0.5 ? 1 : 1 - (age - s.life * 0.5) / (s.life * 0.5);
    }

    // click markers shrink + fade over 0.6s
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      const age = now - m.born;
      if (age > 0.6) {
        this.fxGroup.remove(m.group);
        this.markers.splice(i, 1);
        continue;
      }
      const k = 1 - age / 0.6;
      m.group.scale.setScalar(0.3 + 0.7 * k);
      for (const child of m.group.children) {
        ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = k;
      }
    }

    // muzzle flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      const age = now - f.born;
      if (age > 0.15) {
        this.fxGroup.remove(f.mesh);
        this.flashes.splice(i, 1);
        continue;
      }
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - age / 0.15);
      f.mesh.rotation.z += dt * 10;
    }

    // fireworks
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const fw = this.fireworks[i];
      const age = now - fw.born;
      if (age > 1.5) {
        this.fxGroup.remove(fw.points);
        fw.points.geometry.dispose();
        this.fireworks.splice(i, 1);
        continue;
      }
      const pos = fw.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      for (let p = 0; p < arr.length / 3; p++) {
        arr[p * 3] += fw.vel[p * 3] * dt;
        arr[p * 3 + 1] += fw.vel[p * 3 + 1] * dt;
        arr[p * 3 + 2] += fw.vel[p * 3 + 2] * dt;
        fw.vel[p * 3 + 1] -= 4.5 * dt;
      }
      pos.needsUpdate = true;
      (fw.points.material as THREE.PointsMaterial).opacity = 1 - age / 1.5;
    }

    this.world.update(dt, now);
    this.cam.update(dt);
  }

  render(): void {
    this.renderer.render(this.scene, this.cam.camera);
  }

  // ---------------- picking ----------------
  pickAt(nx: number, ny: number): Pick | null {
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.cam.camera);
    const roots: THREE.Object3D[] = [this.entGroup, this.world.objGroup, this.groundGroup];
    if (this.world.terrain) roots.push(this.world.terrain);
    const hits = this.raycaster.intersectObjects(roots, true);
    const prio: Record<string, number> = { entity: 0, object: 1, ground: 2, terrain: 3 };
    let best: { p: Record<string, unknown>; dist: number; point?: THREE.Vector3 } | null = null;
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      let p: Record<string, unknown> | null = null;
      while (o) {
        if (o.userData.pick) {
          p = o.userData.pick as Record<string, unknown>;
          break;
        }
        o = o.parent;
      }
      if (!p) continue;
      const pk = p.kind as string;
      if (!best || prio[pk] < prio[best.p.kind as string] ||
        (prio[pk] === prio[best.p.kind as string] && h.distance < best.dist)) {
        best = { p, dist: h.distance, point: h.point };
      }
    }
    if (!best) return null;
    const p = best.p;
    switch (p.kind) {
      case 'entity':
        return { kind: 'entity', id: p.id as number };
      case 'object':
        return { kind: 'object', x: p.x as number, y: p.y as number, id: p.id as string };
      case 'ground':
        return { kind: 'ground', uid: p.uid as number };
      case 'terrain': {
        const pt = best.point!;
        return { kind: 'tile', x: worldToTileX(pt.x), y: worldToTileY(pt.z) };
      }
    }
    return null;
  }
}

// Bootstrap + glue: input handling, world click / context menu logic,
// hover text, frame loop. The server is authoritative — clicks only send
// intents; rendering only interpolates what the server sends.
import type { TickUpdate } from '../shared/types.js';
import * as THREE from 'three';
import { S, on } from './state.js';
import { send } from './net.js';
import { GameRenderer, type Pick } from './renderer.js';
import { initLogin } from './ui/login.js';
import { initChat, focusChat, addGameMessage } from './ui/chat.js';
import { initTabs, initDragGlobal, refresh as refreshTabs } from './ui/tabs.js';
import { initModals, closeModals, dialogueAdvance, openProduction, prodCandidatesForObject } from './ui/modals.js';
import { showMenu, hideMenu, menuOpen, type MenuEntry, type MenuSeg } from './ui/contextmenu.js';
import { drawText } from './font.js';
import { tileToWorldX, tileToWorldZ } from './world.js';
import { unlockAudio, playTrack, stopMusic, setMusicVolume, setSfxVolume, sfx } from './audio.js';

const canvas = document.getElementById('world') as HTMLCanvasElement;
const hoverCanvas = document.getElementById('hover-text') as HTMLCanvasElement;
const hoverCtx = hoverCanvas.getContext('2d')!;
hoverCtx.imageSmoothingEnabled = false;

const VIEW_W = 521;
const VIEW_H = 361;
canvas.width = VIEW_W;
canvas.height = VIEW_H;
hoverCanvas.width = VIEW_W;
hoverCanvas.height = 14;

const R = new GameRenderer(canvas, VIEW_W, VIEW_H);

// ---------------- boot ----------------
initChat();
initLogin(); // shows overlay + starts connecting
initTabs({
  setBrightness: (v) => R.setBrightness(v),
  setInvertCam: (b) => { R.cam.invert = b; },
  dropOnWorld: (slot, cx, cy) => {
    const pick = pickAtClient(cx, cy);
    if (!pick) return;
    if (pick.kind === 'entity') send({ t: 'invUseOnNpc', slot, id: pick.id });
    else if (pick.kind === 'object') send({ t: 'invUseOnObj', slot, x: pick.x, y: pick.y, id: pick.id });
  },
  armUseSlot: (slot) => { S.useSlot = slot; },
});
initModals({ fireworks: () => R.spawnFireworks() });
initDragGlobal();

on('init', () => {
  const z = S.self?.z ?? 0;
  R.world.build(z);
  if (S.self) {
    R.cam.snapFollow(tileToWorldX(S.self.x), tileToWorldZ(S.self.y));
  }
  applySettings();
  refreshTabs();
});

on('tick', (tick: TickUpdate) => {
  const now = performance.now() / 1000;
  R.onTick(tick, now);
  if (tick.you.z !== R.world.z) {
    R.world.build(tick.you.z);
    R.cam.snapFollow(tileToWorldX(tick.you.x), tileToWorldZ(tick.you.y));
  }
  gatherSfx(tick);
});

on('music', () => {
  if (S.musicPlaying && S.musicTrack) playTrack(S.musicTrack);
  else stopMusic();
});

function applySettings(): void {
  const num = (k: string, fb: number) => {
    const v = Number(S.settings[k]);
    return Number.isFinite(v) ? v : fb;
  };
  setMusicVolume(num('musicVol', 0.5));
  setSfxVolume(num('sfxVol', 0.5));
  R.setBrightness(num('brightness', 0.5));
  R.cam.invert = Boolean(S.settings.invertCam);
}

let lastGatherTick = -1;
function gatherSfx(tick: TickUpdate): void {
  if (tick.you.anim === 'gather' && tick.you.animTick !== lastGatherTick) {
    lastGatherTick = tick.you.animTick;
    // pick a sound by best matching tool
    let kind = 'chop';
    const items = [tick.you.appearance?.weapon, ...(S.self?.inventory.map((i) => i?.id) ?? [])];
    for (const id of items) {
      const tk = id ? S.itemDefs[id]?.tool?.kind : undefined;
      if (tk === 'pickaxe') { kind = 'pick'; break; }
      if (tk === 'axe') { kind = 'chop'; break; }
    }
    sfx(kind as 'chop' | 'pick');
  }
}

// ---------------- picking helpers ----------------
function ndcFromClient(cx: number, cy: number): { nx: number; ny: number } {
  const r = canvas.getBoundingClientRect();
  return {
    nx: ((cx - r.left) / r.width) * 2 - 1,
    ny: -((cy - r.top) / r.height) * 2 + 1,
  };
}

function pickAtClient(cx: number, cy: number): Pick | null {
  const { nx, ny } = ndcFromClient(cx, cy);
  return R.pickAt(nx, ny);
}

function frameRel(ev: MouseEvent): { x: number; y: number } {
  const frame = document.getElementById('frame')!;
  const r = frame.getBoundingClientRect();
  const scale = r.width / frame.clientWidth || 1;
  return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
}

// ---------------- examine texts (local — defs are client-side) ----------------
function examinePick(pick: Pick): string {
  switch (pick.kind) {
    case 'entity': {
      const ent = S.ents.get(pick.id);
      if (!ent) return 'Nothing interesting happens.';
      if (ent.kind === 'player') return 'A fellow adventurer.';
      return S.npcDefs[ent.type]?.examine ?? `It's ${ent.name}.`;
    }
    case 'object':
      return S.objectDefs[pick.id]?.examine ?? `It's ${S.objectDefs[pick.id]?.name ?? pick.id}.`;
    case 'ground': {
      const g = S.ground.get(pick.uid);
      return g ? (S.itemDefs[g.id]?.examine ?? `It's ${g.id}.`) : 'Nothing interesting happens.';
    }
    case 'tile':
      return 'The ground. Good for walking on.';
  }
}

// ---------------- describe a pick (for hover + menus + default click) ----------------
interface PickAction {
  segs: MenuSeg[];
  cb: () => void;
}

const CYAN = '#40c0e0';
const YELLOW = '#e8d840';
const WHITE = '#ffffff';
const GRAY = '#a0a0a0';

function npcLevelSeg(ent: { combatLevel: number }): MenuSeg {
  return { text: ` (level-${ent.combatLevel})`, color: GRAY };
}

function describePick(pick: Pick): { def: PickAction | null; entries: MenuEntry[] } {
  const entries: MenuEntry[] = [];
  let def: PickAction | null = null;

  if (pick.kind === 'entity') {
    const ent = S.ents.get(pick.id);
    if (!ent) return { def: null, entries };
    // armed spell cast
    if (S.pendingSpell) {
      const sp = S.spells.find((s2) => s2.id === S.pendingSpell);
      def = {
        segs: [{ text: 'Cast ', color: YELLOW }, { text: sp?.name ?? '', color: WHITE }, { text: ' -> ', color: GRAY }, { text: ent.name, color: CYAN }],
        cb: () => {
          send({ t: 'cast', spell: S.pendingSpell!, target: pick.id });
          S.pendingSpell = null;
          addClickRed(ent.x, ent.y);
        },
      };
      entries.push(def);
      return { def, entries };
    }
    // armed item Use
    if (S.useSlot !== null && S.self?.inventory[S.useSlot]) {
      const st = S.self.inventory[S.useSlot]!;
      def = {
        segs: [{ text: 'Use ', color: YELLOW }, { text: S.itemDefs[st.id]?.name ?? st.id, color: CYAN }, { text: ' -> ', color: GRAY }, { text: ent.name, color: CYAN }],
        cb: () => {
          send({ t: 'invUseOnNpc', slot: S.useSlot!, id: pick.id });
          S.useSlot = null;
        },
      };
      entries.push(def);
      return { def, entries };
    }
    if (ent.kind === 'npc') {
      const opts = ent.options ?? S.npcDefs[ent.type]?.options ?? [];
      opts.forEach((opt, idx) => {
        const isAttack = opt.toLowerCase().startsWith('attack');
        const segs: MenuSeg[] = [
          { text: `${opt} `, color: isAttack && ent.combatLevel > S.combatLevel ? '#e03020' : YELLOW },
          { text: ent.name, color: CYAN },
        ];
        if (isAttack && ent.combatLevel > 0) segs.push(npcLevelSeg(ent));
        const entry: MenuEntry = {
          segs,
          cb: () => {
            send({ t: 'npcAct', id: pick.id, opt: idx });
            addClickRed(ent.x, ent.y);
          },
        };
        entries.push(entry);
        if (idx === 0) def = entry;
      });
    }
    entries.push({
      segs: [{ text: 'Examine ', color: GRAY }, { text: ent.name, color: CYAN }],
      cb: () => addGameMessage(examinePick(pick)),
    });
    // walk to their tile
    entries.push({
      segs: [{ text: 'Walk here', color: WHITE }],
      cb: () => walkTo(ent.x, ent.y),
    });
    return { def, entries };
  }

  if (pick.kind === 'object') {
    const odef = S.objectDefs[pick.id];
    if (!odef) return { def: null, entries };
    if (S.useSlot !== null && S.self?.inventory[S.useSlot]) {
      const st = S.self.inventory[S.useSlot]!;
      def = {
        segs: [{ text: 'Use ', color: YELLOW }, { text: S.itemDefs[st.id]?.name ?? st.id, color: CYAN }, { text: ' -> ', color: GRAY }, { text: odef.name, color: CYAN }],
        cb: () => {
          send({ t: 'invUseOnObj', slot: S.useSlot!, x: pick.x, y: pick.y, id: pick.id });
          S.useSlot = null;
        },
      };
      entries.push(def);
      return { def, entries };
    }
    odef.options.forEach((opt, idx) => {
      const entry: MenuEntry = {
        segs: [{ text: `${opt} `, color: YELLOW }, { text: odef.name, color: CYAN }],
        cb: () => {
          send({ t: 'objAct', x: pick.x, y: pick.y, id: pick.id, opt: idx });
          addClickRed(pick.x, pick.y);
          // production facilities: still send objAct (server no-ops), then open the panel
          if (idx === 0 && (odef.kind === 'furnace' || odef.kind === 'anvil' || odef.kind === 'range')) {
            const cands = prodCandidatesForObject(odef.kind);
            if (cands.length) {
              openProduction(odef.kind === 'furnace' ? 'Smelting' : odef.kind === 'anvil' ? 'Smithing' : 'Cooking', cands);
            }
          }
        },
      };
      entries.push(entry);
      if (idx === 0) def = entry;
    });
    entries.push({
      segs: [{ text: 'Examine ', color: GRAY }, { text: odef.name, color: CYAN }],
      cb: () => addGameMessage(examinePick(pick)),
    });
    entries.push({ segs: [{ text: 'Walk here', color: WHITE }], cb: () => walkTo(pick.x, pick.y) });
    return { def, entries };
  }

  if (pick.kind === 'ground') {
    const g = S.ground.get(pick.uid);
    if (!g) return { def: null, entries };
    const name = S.itemDefs[g.id]?.name ?? g.id;
    def = {
      segs: [{ text: 'Take ', color: YELLOW }, { text: name, color: CYAN }],
      cb: () => {
        send({ t: 'groundAct', uid: pick.uid, opt: 0 });
        addClickRed(g.x, g.y);
      },
    };
    entries.push(def);
    entries.push({
      segs: [{ text: 'Examine ', color: GRAY }, { text: name, color: CYAN }],
      cb: () => addGameMessage(examinePick(pick)),
    });
    entries.push({ segs: [{ text: 'Walk here', color: WHITE }], cb: () => walkTo(g.x, g.y) });
    return { def, entries };
  }

  // tile
  if (S.useSlot !== null) {
    def = { segs: [{ text: 'Cancel Use', color: GRAY }], cb: () => { S.useSlot = null; } };
    entries.push(def);
  }
  const walk: MenuEntry = { segs: [{ text: 'Walk here', color: WHITE }], cb: () => walkTo(pick.x, pick.y) };
  entries.push(walk);
  if (!def) def = walk;
  return { def, entries };
}

function walkTo(x: number, y: number): void {
  send({ t: 'walk', x, y, run: S.you?.run ?? false });
  R.addClickMarker(tileToWorldX(x), tileToWorldZ(y), false);
}

function addClickRed(x: number, y: number): void {
  R.addClickMarker(tileToWorldX(x), tileToWorldZ(y), true);
}

// ---------------- mouse input ----------------
let lastMouse: { cx: number; cy: number } | null = null;
let middleDragging = false;

canvas.addEventListener('mousemove', (e) => {
  lastMouse = { cx: e.clientX, cy: e.clientY };
});

canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  if (e.button === 1) {
    e.preventDefault();
    middleDragging = true;
    R.cam.startDrag();
    canvas.setPointerCapture(e.pointerId);
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (middleDragging) R.cam.dragBy(e.movementX);
});

canvas.addEventListener('pointerup', (e) => {
  if (e.button === 1) {
    middleDragging = false;
    R.cam.endDrag();
  }
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  R.cam.zoom(e.deltaY > 0 ? 2 : -2);
}, { passive: false });

canvas.addEventListener('click', (e) => {
  unlockAudio();
  if (menuOpen()) {
    hideMenu();
    return;
  }
  if (!S.loggedIn) return;
  const pick = pickAtClient(e.clientX, e.clientY);
  if (!pick) return;
  const { def } = describePick(pick);
  if (def) def.cb();
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!S.loggedIn) return;
  const pick = pickAtClient(e.clientX, e.clientY);
  if (!pick) return;
  const { entries } = describePick(pick);
  if (!entries.length) return;
  const p = frameRel(e);
  showMenu(p.x, p.y, entries);
});

// click-away closes the menu
document.addEventListener('mousedown', (e) => {
  if (menuOpen() && !(e.target as HTMLElement).closest('#ctxmenu')) hideMenu();
});

// ---------------- keyboard input ----------------
const keysDown = new Set<string>();

function updateCameraKeys(): void {
  const left = keysDown.has('ArrowLeft') ? 1 : 0;
  const right = keysDown.has('ArrowRight') ? 1 : 0;
  const up = keysDown.has('ArrowUp') ? 1 : 0;
  const down = keysDown.has('ArrowDown') ? 1 : 0;
  R.cam.setRotDir(right - left);
  R.cam.setZoomDir(down - up);
}

document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
  unlockAudio();
  if (e.key.startsWith('Arrow')) {
    keysDown.add(e.key);
    updateCameraKeys();
    e.preventDefault();
    return;
  }
  switch (e.key) {
    case 'Enter':
      if (dialogueAdvance()) {
        e.preventDefault();
        return;
      }
      focusChat();
      e.preventDefault();
      break;
    case ' ':
      if (dialogueAdvance()) e.preventDefault();
      break;
    case 'Escape':
      S.pendingSpell = null;
      S.useSlot = null;
      closeModals();
      break;
  }
});

document.addEventListener('keyup', (e) => {
  if (e.key.startsWith('Arrow')) {
    keysDown.delete(e.key);
    updateCameraKeys();
  }
});

// ---------------- hover text ----------------
function updateHover(): void {
  hoverCtx.clearRect(0, 0, hoverCanvas.width, hoverCanvas.height);
  if (!S.loggedIn || !lastMouse) return;
  const { cx, cy } = lastMouse;
  const r = canvas.getBoundingClientRect();
  if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return;
  const pick = pickAtClient(cx, cy);
  if (!pick) return;
  const { def } = describePick(pick);
  if (!def) return;
  let x = 4;
  for (const seg of def.segs) {
    x += drawText(hoverCtx, x, 3, seg.text, seg.color, 1, true) + 1;
  }
}

// ---------------- frame loop ----------------
let lastTime = performance.now();
function frame(): void {
  const nowMs = performance.now();
  const dt = Math.min(0.1, (nowMs - lastTime) / 1000);
  lastTime = nowMs;
  if (S.loggedIn) {
    const p = R.playerPos();
    if (p) {
      R.cam.followX = p.x;
      R.cam.followZ = p.z;
    }
  }
  R.update(dt);
  updateHover();
  R.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Dev/test hook: lets browser-console automation drive and inspect the
// client (used by headless integration tests; harmless in production).
(window as unknown as { __openrs: unknown }).__openrs = {
  S,
  tileToClient: (x: number, y: number): { x: number; y: number } | null => {
    const wx = tileToWorldX(x);
    const wz = tileToWorldZ(y);
    const v = new THREE.Vector3(wx, R.world.groundHeightAt(wx, wz) + 0.3, wz);
    v.project(R.cam.camera);
    if (v.z > 1 || v.x < -1 || v.x > 1 || v.y < -1 || v.y > 1) return null;
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.round(r.left + ((v.x + 1) / 2) * r.width),
      y: Math.round(r.top + ((1 - v.y) / 2) * r.height),
    };
  },
};

// Procedural articulated low-poly characters + tick-phase keyframe
// animation. Humanoids have group pivots at shoulders/hips/neck; small
// critters (chicken/rat/cow) get simple box bodies.
import * as THREE from 'three';
import { mat } from './world.js';
import { S } from './state.js';

export interface Rig {
  group: THREE.Group;
  head?: THREE.Group;
  torso?: THREE.Mesh;
  armL?: THREE.Group;
  armR?: THREE.Group;
  legL?: THREE.Group;
  legR?: THREE.Group;
  weapon?: THREE.Mesh;
  critter: boolean;
  baseY: number;
}

function box(w: number, h: number, d: number, color: string): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
}

export interface BodyColors {
  skin: string;
  torso: string;
  legs: string;
  hair?: string;
}

/** Build an articulated humanoid. Faces +Z at yaw 0. */
export function makeHumanoid(colors: BodyColors, scale: number, weaponColor?: string): Rig {
  const g = new THREE.Group();
  const skin = colors.skin;
  const torsoC = colors.torso;
  const legsC = colors.legs;
  const hairC = colors.hair ?? '#3a2a18';

  // torso: center at hip + torso/2
  const torso = box(0.52, 0.62, 0.3, torsoC);
  torso.position.y = 0.85;
  g.add(torso);

  // head pivot at neck
  const headPivot = new THREE.Group();
  headPivot.position.y = 1.2;
  const head = box(0.34, 0.34, 0.32, skin);
  head.position.y = 0.19;
  headPivot.add(head);
  const hair = box(0.36, 0.12, 0.34, hairC);
  hair.position.y = 0.36;
  headPivot.add(hair);
  g.add(headPivot);

  // arms: pivot at shoulders
  const mkArm = (side: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0.33 * side, 1.1, 0);
    const arm = box(0.16, 0.55, 0.18, torsoC);
    arm.position.y = -0.26;
    pivot.add(arm);
    const hand = box(0.14, 0.12, 0.15, skin);
    hand.position.y = -0.58;
    pivot.add(hand);
    g.add(pivot);
    return pivot;
  };
  const armL = mkArm(-1);
  const armR = mkArm(1);

  // weapon in right hand
  let weapon: THREE.Mesh | undefined;
  if (weaponColor) {
    weapon = box(0.07, 0.75, 0.12, weaponColor);
    weapon.position.set(0, -0.85, 0.1);
    armR.add(weapon);
  }

  // legs: pivot at hips
  const mkLeg = (side: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0.14 * side, 0.56, 0);
    const leg = box(0.19, 0.55, 0.2, legsC);
    leg.position.y = -0.28;
    pivot.add(leg);
    g.add(pivot);
    return pivot;
  };
  const legL = mkLeg(-1);
  const legR = mkLeg(1);

  g.scale.setScalar(scale);
  return { group: g, head: headPivot, torso, armL, armR, legL, legR, weapon, critter: false, baseY: 0 };
}

/** Simple box-body critters for non-humanoid NPCs. */
export function makeCritter(kind: string, colors: BodyColors, scale: number): Rig {
  const g = new THREE.Group();
  const bodyC = colors.torso || '#cccccc';
  const skinC = colors.skin || '#dddddd';
  if (kind.includes('chicken') || kind.includes('duck')) {
    const body = box(0.34, 0.3, 0.42, bodyC);
    body.position.y = 0.32;
    g.add(body);
    const head = box(0.18, 0.2, 0.18, bodyC);
    head.position.set(0, 0.55, 0.22);
    g.add(head);
    const beak = box(0.08, 0.06, 0.12, '#d89020');
    beak.position.set(0, 0.52, 0.34);
    g.add(beak);
    const comb = box(0.05, 0.08, 0.1, '#c03030');
    comb.position.set(0, 0.68, 0.2);
    g.add(comb);
    for (const s of [-1, 1]) {
      const leg = box(0.05, 0.18, 0.05, '#d89020');
      leg.position.set(0.08 * s, 0.09, 0);
      g.add(leg);
    }
  } else if (kind.includes('rat')) {
    const body = box(0.3, 0.22, 0.5, bodyC);
    body.position.y = 0.16;
    g.add(body);
    const head = box(0.18, 0.16, 0.2, bodyC);
    head.position.set(0, 0.2, 0.32);
    g.add(head);
    const tail = box(0.04, 0.04, 0.4, skinC);
    tail.position.set(0, 0.1, -0.42);
    g.add(tail);
    for (const s of [-1, 1]) {
      const ear = box(0.07, 0.08, 0.02, skinC);
      ear.position.set(0.06 * s, 0.3, 0.3);
      g.add(ear);
    }
  } else if (kind.includes('cow') || kind.includes('sheep') || kind.includes('goat')) {
    const body = box(0.5, 0.45, 0.85, bodyC);
    body.position.y = 0.5;
    g.add(body);
    const head = box(0.3, 0.3, 0.3, skinC);
    head.position.set(0, 0.72, 0.55);
    g.add(head);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = box(0.11, 0.3, 0.11, colors.legs || bodyC);
        leg.position.set(0.16 * sx, 0.15, 0.28 * sz);
        g.add(leg);
      }
    }
  } else {
    // generic small critter
    const body = box(0.4, 0.35, 0.4, bodyC);
    body.position.y = 0.3;
    g.add(body);
    const head = box(0.24, 0.24, 0.24, skinC);
    head.position.set(0, 0.6, 0.15);
    g.add(head);
  }
  g.scale.setScalar(scale);
  return { group: g, critter: true, baseY: 0 };
}

const CRITTER_KINDS = ['chicken', 'duck', 'rat', 'cow', 'sheep', 'goat'];

export function isCritter(type: string): boolean {
  return CRITTER_KINDS.some((k) => type.includes(k));
}

/** Build the rig for an entity view. */
export function makeRigFor(
  kind: 'player' | 'npc',
  type: string,
  appearance: BodyColors & { weapon?: string } | undefined,
  size: number,
): Rig {
  let colors: BodyColors = { skin: '#d8a878', torso: '#6a7a4a', legs: '#4a3f2d', hair: '#3a2a18' };
  let scale = size || 1;
  let weaponColor: string | undefined;
  if (kind === 'npc') {
    const def = S.npcDefs[type];
    if (def) {
      colors = { skin: def.colors.skin, torso: def.colors.torso, legs: def.colors.legs, hair: def.colors.hair };
      scale = def.size || 1;
    }
  } else if (appearance) {
    colors = appearance;
    if (appearance.weapon) {
      const wdef = S.itemDefs[appearance.weapon];
      weaponColor = wdef?.color ?? '#b0b0b0';
    }
  }
  if (kind === 'npc' && isCritter(type)) return makeCritter(type, colors, scale);
  return makeHumanoid(colors, scale, weaponColor);
}

// ---------------- animation ----------------
function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Drive a rig's pose from its anim state. `time` = seconds (performance
 * clock), `animStart` = time the anim began, `movePhase` advances with
 * distance travelled for walk cycles.
 */
export function animateRig(rig: Rig, anim: string, time: number, animStart: number, movePhase: number): void {
  const t = time - animStart;
  // reset to neutral
  if (!rig.critter) {
    const { head, armL, armR, legL, legR, torso } = rig;
    if (head) head.rotation.set(0, 0, 0);
    if (armL) armL.rotation.set(0, 0, 0.06);
    if (armR) armR.rotation.set(0, 0, -0.06);
    if (legL) legL.rotation.set(0, 0, 0);
    if (legR) legR.rotation.set(0, 0, 0);
    if (torso) torso.rotation.set(0, 0, 0);
    rig.group.rotation.x = 0;
    rig.group.rotation.z = 0;
    rig.group.position.y = rig.baseY;
  } else {
    rig.group.rotation.x = 0;
    rig.group.position.y = rig.baseY;
  }

  if (anim.startsWith('emote:')) {
    animateEmote(rig, anim.slice(6), t);
    return;
  }

  switch (anim) {
    case 'walk':
    case 'run': {
      const freq = anim === 'run' ? 9 : 6;
      const ph = movePhase * freq;
      const amp = anim === 'run' ? 0.75 : 0.55;
      if (rig.critter) {
        rig.group.position.y = rig.baseY + Math.abs(Math.sin(ph)) * 0.05;
        break;
      }
      if (rig.legL) rig.legL.rotation.x = Math.sin(ph) * amp;
      if (rig.legR) rig.legR.rotation.x = -Math.sin(ph) * amp;
      if (rig.armL) rig.armL.rotation.x = -Math.sin(ph) * amp * 0.7;
      if (rig.armR) rig.armR.rotation.x = Math.sin(ph) * amp * 0.7;
      break;
    }
    case 'attack': {
      // overhead swing over ~450ms
      const p = clamp01(t / 0.45);
      const swing = p < 0.4 ? -2.2 * (p / 0.4) : -2.2 + 2.9 * ((p - 0.4) / 0.6);
      if (rig.armR) rig.armR.rotation.x = swing;
      if (rig.armL) rig.armL.rotation.x = -0.3;
      if (rig.torso) rig.torso.rotation.y = p < 0.4 ? 0.3 * (p / 0.4) : 0.3 - 0.5 * ((p - 0.4) / 0.6);
      break;
    }
    case 'block':
      if (rig.armR) rig.armR.rotation.set(-1.4, 0, -0.7);
      if (rig.armL) rig.armL.rotation.set(-1.4, 0, 0.7);
      break;
    case 'death': {
      const p = clamp01(t / 0.7);
      rig.group.rotation.x = -Math.PI / 2 * p;
      rig.group.position.y = rig.baseY - p * 0.1;
      break;
    }
    case 'gather': {
      // cyclic chop/mine swing
      const ph = t * 4.5;
      const swing = -1.9 + 2.4 * Math.abs(Math.sin(ph));
      if (rig.armR) rig.armR.rotation.x = -swing;
      if (rig.torso) rig.torso.rotation.x = 0.15 * Math.abs(Math.sin(ph));
      break;
    }
    case 'idle':
    default: {
      const ph = t * 1.6;
      if (rig.critter) {
        rig.group.position.y = rig.baseY + Math.sin(ph * 2) * 0.015;
        break;
      }
      if (rig.armL) rig.armL.rotation.x = Math.sin(ph) * 0.05;
      if (rig.armR) rig.armR.rotation.x = -Math.sin(ph) * 0.05;
      if (rig.torso) rig.torso.rotation.z = Math.sin(ph * 0.7) * 0.02;
      break;
    }
  }
}

function animateEmote(rig: Rig, id: string, t: number): void {
  if (rig.critter) {
    rig.group.position.y = rig.baseY + Math.abs(Math.sin(t * 6)) * 0.08;
    return;
  }
  switch (id) {
    case 'wave': {
      if (rig.armR) rig.armR.rotation.set(-2.6, 0, Math.sin(t * 9) * 0.5 - 0.3);
      break;
    }
    case 'dance': {
      rig.group.rotation.y = t * 4;
      const pump = Math.sin(t * 8);
      if (rig.armL) rig.armL.rotation.x = -1.8 + pump * 0.6;
      if (rig.armR) rig.armR.rotation.x = -1.8 - pump * 0.6;
      rig.group.position.y = rig.baseY + Math.abs(Math.sin(t * 8)) * 0.06;
      break;
    }
    case 'bow': {
      const p = clamp01(Math.min(t / 0.4, 1)) * (t > 1.6 ? clamp01(1 - (t - 1.6) / 0.4) : 1);
      if (rig.torso) rig.torso.rotation.x = p * 0.9;
      if (rig.head) rig.head.rotation.x = p * 0.4;
      break;
    }
    case 'cheer': {
      if (rig.armL) rig.armL.rotation.set(-2.8, 0, 0.3);
      if (rig.armR) rig.armR.rotation.set(-2.8, 0, -0.3);
      rig.group.position.y = rig.baseY + Math.abs(Math.sin(t * 6)) * 0.08;
      break;
    }
    case 'yes':
      if (rig.head) rig.head.rotation.x = Math.sin(t * 5) * 0.4;
      break;
    case 'no':
      if (rig.head) rig.head.rotation.y = Math.sin(t * 5) * 0.5;
      break;
    case 'laugh':
      if (rig.head) rig.head.rotation.x = -0.3 + Math.sin(t * 10) * 0.12;
      if (rig.torso) rig.torso.rotation.x = Math.sin(t * 10) * 0.06;
      break;
    case 'angry':
      if (rig.armL) rig.armL.rotation.set(-1.2, 0, 0.5 + Math.sin(t * 12) * 0.1);
      if (rig.armR) rig.armR.rotation.set(-1.2, 0, -0.5 - Math.sin(t * 12) * 0.1);
      break;
  }
}

/** Colors a player's body by equipment (body armour hint color). */
export function tintFromEquipment(rig: Rig, torsoItemColor?: string): void {
  if (rig.torso && torsoItemColor) {
    (rig.torso.material as THREE.MeshBasicMaterial) = mat(torsoItemColor);
  }
}

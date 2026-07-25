// Core shared types: combat styles, item stacks, entity views, skill state.
import type { SkillId, EquipSlot } from './constants.js';

export interface ItemStack {
  id: string;   // item definition id (string key from data/items.json)
  qty: number;
}

export type Inventory = (ItemStack | null)[];

export interface SkillState {
  xp: number;
  // current (boosted/drained) level for hp/prayer; derived = levelForXp(xp)
  current?: number;
}

export type SkillMap = Record<SkillId, SkillState>;

// ---- Combat styles ----
export type XpMode = 'attack' | 'strength' | 'defence' | 'shared' | 'ranged' | 'magic';
export type AtkType = 'stab' | 'slash' | 'crush' | 'ranged' | 'magic';

export interface CombatStyle {
  name: string;          // "Accurate", "Aggressive", ...
  atkType: AtkType;      // which attack bonus is used
  xpMode: XpMode;        // where combat XP goes ('shared' = controlled: split atk/str/def)
}

// ---- Equipment bonuses ----
export interface Bonuses {
  astab: number; aslash: number; acrush: number; amagic: number; arange: number;
  dstab: number; dslash: number; dcrush: number; dmagic: number; drange: number;
  strength: number;   // melee strength bonus
  rstr: number;       // ranged strength bonus (on bows; arrows carry their own)
  pray: number;
  speed?: number;     // weapon attack speed in ticks (weapon only)
}

export const ZERO_BONUSES: Bonuses = {
  astab: 0, aslash: 0, acrush: 0, amagic: 0, arange: 0,
  dstab: 0, dslash: 0, dcrush: 0, dmagic: 0, drange: 0,
  strength: 0, rstr: 0, pray: 0,
};

// ---- Entities streamed to the client ----
export interface EntityView {
  id: number;               // runtime instance id (players are 1..N, npcs 10000+)
  kind: 'player' | 'npc';
  type: string;             // npc def id, or 'player'
  name: string;
  combatLevel: number;
  x: number; y: number; z: number;
  px: number; py: number;   // previous tile (for client interpolation)
  dir: number;              // 0..7 facing
  anim: string;             // 'idle'|'walk'|'run'|'attack'|'block'|'death'|'gather'|'emote:*'
  animTick: number;         // tick when anim started (client times keyframes from this)
  hp: number; hpMax: number;
  inCombat: boolean;
  dead: boolean;
  overhead?: string;        // overhead text (chat / hitsplat label)
  options?: string[];       // right-click options for NPCs
  appearance?: { torso: string; legs: string; skin: string; hair: string; weapon?: string };
}

export interface GroundItemView {
  uid: number;
  id: string;
  qty: number;
  x: number; y: number; z: number;
  ticksLeft: number;
}

export interface ObjectView {
  id: string;               // object def id
  x: number; y: number; z: number;
  state: string;            // 'normal' | 'depleted' | 'burning' | custom
  stateTicks?: number;      // ticks until it reverts (fires, depleted resources)
}

export interface HitSplat {
  target: number;           // entity id
  amount: number;
  kind: 'damage' | 'miss' | 'heal' | 'poison';
}

export interface ChatMsg {
  from: string;
  text: string;
  kind: 'public' | 'game' | 'private' | 'clan' | 'trade';
}

export interface FireView extends ObjectView {}

export interface TickUpdate {
  t: 'tick';
  n: number;                 // tick counter
  you: EntityView & { run: boolean; energy: number; special?: Record<string, unknown> };
  ents: EntityView[];
  objs: ObjectView[];        // objects with non-default state near you (fires, depleted)
  ground: GroundItemView[];
  splats: HitSplat[];
  chats: ChatMsg[];
}

export interface SelfState {
  name: string;
  x: number; y: number; z: number;
  run: boolean;
  autoRetaliate: boolean;
  styleIdx: number;
  autocast: string | null;   // spell id
  combatLevel: number;
  totalLevel: number;
  questPoints: number;
  skills: SkillMap;
  inventory: Inventory;
  equipment: Record<EquipSlot, ItemStack | null>;
  prayersActive: string[];
  prayerPoints: number;
  prayerMax: number;
}

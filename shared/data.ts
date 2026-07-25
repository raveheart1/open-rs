// Schemas for the JSON content files in /data. Server validates loosely and
// treats these as pure data — new content is added by editing JSON only.
import type { SkillId, EquipSlot } from './constants.js';
import type { CombatStyle, Bonuses } from './types.js';

// ---------- items.json : Record<string, ItemDef> ----------
export interface ItemDef {
  name: string;
  examine: string;
  stackable?: boolean;          // coins, runes, arrows, feathers...
  value: number;                // base coins value; shops derive prices from it
  notedFrom?: string;           // set ON the noted variant: id of the real item
  equip?: {
    slot: EquipSlot;
    req?: Partial<Record<SkillId, number>>;
    bonuses: Partial<Bonuses> & { speed?: number };
    styles: CombatStyle[];      // weapon combat styles (non-weapons: single default)
    twoHanded?: boolean;        // occupies shield slot too (2h swords, bows)
    ranged?: boolean;           // weapon fires ammo from the ammo slot
    ammoKinds?: string[];       // e.g. ['arrow'] — which ammo this weapon accepts
    providesRune?: string;      // staves: unlimited rune of this type while wielded
  };
  food?: { heal: number };
  bone?: { xp: number };        // bury for prayer xp
  tool?: { kind: 'axe' | 'pickaxe' | 'hammer' | 'knife' | 'tinderbox' | 'needle' | 'chisel' | 'net' | 'rod' | 'flyrod' | 'harpoon'; tier?: number };
  icon: IconSpec;               // procedural icon recipe (client renders to canvas)
  color?: string;               // hint color for 3d ground model / held weapon
}

export interface IconSpec {
  shape: string;  // sword|dagger|scimitar|2h|axe|pick|helmet|medhelm|body|chain|legs|shield|kite|bow|arrow|staff|robe|hat|fish|rawfish|log|ore|bar|rune|bone|food|coin|gem|hide|leather|tool|potion|key|quest|book|feather|string|shaft|amulet|ring|cape|boots|gloves|rock|essence|crate|egg|misc
  c1: string;     // primary color
  c2?: string;    // secondary color
  c3?: string;    // accent
}

// ---------- npcs.json : Record<string, NpcDef> ----------
export interface NpcDef {
  name: string;
  examine: string;
  level: number;                          // combat level (0 = non-combat)
  stats: { attack: number; strength: number; defence: number; hitpoints: number; ranged: number; magic: number; prayer?: number };
  maxHit: number;
  attackSpeed: number;                    // ticks between attacks
  aggressive: boolean;
  aggroRadius: number;                    // tiles; 0 = never aggressive
  wanderRadius: number;                   // random walk radius around spawn
  respawnTicks: number;
  attackable: boolean;
  pickpocket?: { level: number; xp: number; stunTicks: number; damage: number; loot: { item: string; min: number; max: number }[] };
  drops?: DropEntry[];
  options: string[];                      // e.g. ['Talk-to','Attack','Pickpocket','Trade','Bank']
  size: number;                           // render scale
  colors: { skin: string; torso: string; legs: string; hair?: string };
  shop?: string;                          // shop id opened with Trade
  banker?: boolean;                       // opens bank
  chat?: string;                          // one-line chatter for non-quest Talk-to
}

export interface DropEntry {
  item: string;
  min: number;
  max: number;
  rarity: number;                         // 1 = always; otherwise 1-in-N chance
}

// ---------- objects.json : Record<string, ObjectDef> ----------
export interface ObjectDef {
  name: string;
  examine: string;
  options: string[];                      // left-to-right; first = default action
  // Gathering resources (trees, rocks): chop/mine with depletion + respawn.
  resource?: {
    skill: SkillId;
    level: number;
    toolKind: string;                     // 'axe' | 'pickaxe' (best tier in inv wins)
    xp: number;
    low: number; high: number;            // gather roll bounds vs 255
    product: { item: string; min: number; max: number };
    respawnTicks: number;
    depletedState: string;                // state shown while exhausted
    rollEveryTicks: number;               // attempt cadence (usually 4)
  };
  // Fishing spots: never deplete, random catch among unlocked entries.
  fishing?: {
    toolKind: string;                     // 'net' | 'rod' | 'flyrod' | 'harpoon'
    catches: { item: string; level: number; xp: number; low: number; high: number }[];
    rollEveryTicks: number;
  };
  // Thieving stalls: loot, respawn, may alert guards.
  stall?: {
    level: number; xp: number;
    loot: { item: string; min: number; max: number }[];
    respawnTicks: number;
  };
  // Simple typed interactables handled by dedicated server systems.
  kind?: 'furnace' | 'anvil' | 'range' | 'altar_prayer' | 'altar_rune' | 'bank' | 'ladder_up' | 'ladder_down' | 'door' | 'decor';
  runeAltar?: string;                     // for altar_rune: output rune item id
  ladderTo?: { x: number; y: number; z: number }; // for ladders
  render: RenderSpec;
}

export interface RenderSpec {
  kind: 'tree' | 'stump' | 'rock' | 'spot' | 'furnace' | 'anvil' | 'range' | 'altar' | 'bank' | 'ladder' | 'stall' | 'counter' | 'table' | 'crate' | 'barrel' | 'fire' | 'building' | 'fence' | 'decor';
  c1: string; c2?: string; c3?: string;
  scale?: number;
}

// ---------- recipes.json : Recipe[] ----------
export type Recipe =
  | { type: 'smelt'; level: number; xp: number; inputs: Record<string, number>; output: { item: string; qty: number }; name: string }
  | { type: 'smith'; level: number; xp: number; bars: Record<string, number>; output: { item: string; qty: number }; name: string }
  | { type: 'cook'; level: number; xp: number; input: string; output: string; burnt: string; burnLow: number; burnHigh: number; name: string }
  | { type: 'craft'; level: number; xp: number; tool: string; consume?: Record<string, number>; inputs: Record<string, number>; output: { item: string; qty: number }; name: string }
  | { type: 'fletch'; level: number; xp: number; tool?: string; inputs: Record<string, number>; output: { item: string; qty: number }; name: string }
  | { type: 'rune'; level: number; xp: number; input: string; output: string; multiEvery?: number; name: string } // multiEvery: +1 rune per N levels
  | { type: 'fire'; level: number; xp: number; input: string; name: string }; // log burning (tinderbox)

// ---------- spells.json : SpellDef[] ----------
export interface SpellDef {
  id: string;
  name: string;
  level: number;
  xp: number;              // base xp per cast (plus 2 per damage dealt)
  maxHit: number;
  runes: Record<string, number>;
  icon: IconSpec;
}

// ---------- prayers.json : PrayerDef[] ----------
export interface PrayerDef {
  id: string;
  name: string;
  level: number;
  drainPerTick: number;    // drain points consumed per tick while active (before prayer bonus)
  effect:
    | { kind: 'attack' | 'strength' | 'defence'; mult: number }   // multiplies level (1.05/1.10/1.15)
    | { kind: 'protect_melee' | 'protect_ranged' | 'protect_magic' }
    | { kind: 'restore' };                                        // rapid restore flavour (small regen boost)
}

// ---------- shops.json : Record<string, ShopDef> ----------
export interface ShopDef {
  name: string;
  // Restock: every restockTicks, stock moves 1 toward the default amount.
  restockTicks: number;
  stock: { item: string; qty: number }[];
  buysAnything?: boolean;  // general store buys any item
}

// ---------- quests.json : QuestDef[] ----------
export interface QuestDef {
  id: string;
  name: string;
  description: string;
  questPoints: number;
  startNpc: string;                       // npc id that offers it
  requirements?: { skills?: Partial<Record<SkillId, number>>; quests?: string[]; items?: Record<string, number> };
  stages: string[];                       // journal text per stage index
  // Optional kill-counter task: while quest stage == stageActive, killing `npc`
  // increments a counter; reaching `count` auto-advances to stageActive+1.
  killTask?: { npc: string; count: number; stageActive: number };
  rewards: { xp?: Partial<Record<SkillId, number>>; items?: { item: string; qty: number }[] };
  dialogue: Record<string, DialogueNode>; // node ids -> nodes; entry node 'start'
}

export interface DialogueNode {
  speaker: 'npc' | 'player';
  text: string;
  next?: string;                          // continue to node id
  options?: { text: string; next: string; cond?: DialogueCond }[];
  cond?: DialogueCond;                    // node only shown if cond passes; else jump to condElse
  condElse?: string;
  action?: DialogueAction;
}

export type DialogueCond =
  | { kind: 'questStage'; quest: string; op: 'eq' | 'gte' | 'lt'; value: number }
  | { kind: 'hasItems'; items: Record<string, number> }
  | { kind: 'skill'; skill: SkillId; level: number };

export type DialogueAction =
  | { kind: 'startQuest'; quest: string }
  | { kind: 'setStage'; quest: string; stage: number }
  | { kind: 'takeItems'; items: Record<string, number> }
  | { kind: 'giveItems'; items: { item: string; qty: number }[] }
  | { kind: 'completeQuest'; quest: string }
  | { kind: 'openShop'; shop: string }
  | { kind: 'openBank' }
  | { kind: 'heal' };

// ---------- map.json : MapData ----------
// The tile grid is derived from declarative regions + placements by the
// server's map builder. Regions later in the list override earlier ones.
export interface MapData {
  z: number;                    // which z-level this file describes
  regions: Region[];
  water: Rect[];                // water tiles (impassable unless bridge)
  bridges: Rect[];              // walkable water crossings
  walls: WallSeg[];             // building walls with door gaps
  objects: { id: string; x: number; y: number }[];
  npcs: { id: string; x: number; y: number; wanderRadius?: number }[];
  guards?: { x: number; y: number; patrol: Rect }[]; // town guards watching stalls
}

export interface Region extends Rect {
  color: number;                // index into TILE_COLORS
  height: number;               // base height
  jitter?: number;              // random +/- height noise
  border?: number;              // blend width
}

export interface Rect { x1: number; y1: number; x2: number; y2: number }

export interface WallSeg {
  // axis-aligned wall line with optional door gaps; creates blocked + rendered edges
  x1: number; y1: number; x2: number; y2: number;
  doors?: { x: number; y: number }[];
}

// Built, per-tile data sent to the client / used server-side.
export interface TileData {
  w: number; h: number;
  heights: number[];            // w*h per z
  colors: number[];             // palette index per tile per z
  flags: number[];              // TileFlag bits per tile per z
}

export const enum TileFlag {
  Blocked = 1,       // whole tile impassable (water, walls, solid objects)
  BlockN = 2, BlockE = 4, BlockS = 8, BlockW = 16,   // edge blocks (walls)
  WallN = 32, WallE = 64, WallS = 128, WallW = 256,  // rendered wall edges
  Water = 512,
  Bridge = 1024,
}

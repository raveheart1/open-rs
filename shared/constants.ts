// Global constants shared by server and client.

export const TICK_MS = 600;          // one game tick = 600ms, everything resolves on ticks
export const MAP_SIZE = 128;         // 128x128 tiles per z-level
export const Z_LEVELS = 2;           // 0 = surface, 1 = dungeon
export const INV_SIZE = 28;
export const BANK_TABS = 9;
export const VIEW_RADIUS = 30;       // tiles around the player the server streams
export const WS_PORT = 8090;
export const AUTOSAVE_TICKS = 50;    // 50 ticks = 30s
export const GROUND_ITEM_DESPAWN = 60; // ticks

export const SKILLS = [
  'attack', 'strength', 'defence', 'ranged', 'magic', 'hitpoints', 'prayer',
  'woodcutting', 'mining', 'fishing', 'cooking', 'firemaking', 'smithing',
  'crafting', 'fletching', 'thieving', 'runecrafting',
  'agility', 'herblore', 'slayer', 'farming', 'construction', 'hunter',
] as const;

export type SkillId = (typeof SKILLS)[number];
export const TOTAL_LEVEL_MAX = SKILLS.length * 99;

// Skills with real content at launch; the rest are visible + XP-able but have no training methods.
export const ACTIVE_SKILLS: SkillId[] = [
  'attack', 'strength', 'defence', 'ranged', 'magic', 'hitpoints', 'prayer',
  'woodcutting', 'mining', 'fishing', 'cooking', 'firemaking', 'smithing',
  'crafting', 'fletching', 'thieving', 'runecrafting',
];

export const EQUIP_SLOTS = [
  'head', 'cape', 'amulet', 'weapon', 'body', 'shield',
  'legs', 'hands', 'feet', 'ring', 'ammo',
] as const;

export type EquipSlot = (typeof EQUIP_SLOTS)[number];

// Right-hand side panel tabs, in order (14).
export const UI_TABS = [
  'combat', 'stats', 'quests', 'inventory', 'equipment', 'prayer', 'magic',
  'friends', 'ignore', 'logout', 'settings', 'emotes', 'music', 'clan',
] as const;

export type UiTab = (typeof UI_TABS)[number];

export const SPAWN_POINT = { x: 64, y: 72, z: 0 }; // town square
export const DEATH_RESPAWN = { x: 64, y: 72, z: 0 };

// Fixed earthy terrain palette (index = color id stored per tile).
export const TILE_COLORS = [
  '#5b7c3a', // 0 grass
  '#4e6d33', // 1 grass dark
  '#6b8a44', // 2 grass light
  '#7a6a4a', // 3 dirt path
  '#8a7a55', // 4 sand
  '#6e6e6e', // 5 stone floor
  '#5a5a5a', // 6 stone dark (dungeon)
  '#4a4a52', // 7 dungeon floor
  '#3a5a8a', // 8 water (terrain mesh under the water plane)
  '#2d4a2d', // 9 swamp/dark forest floor
  '#777777', // 10 gravel (mine)
] as const;

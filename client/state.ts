// Client-side mirror of authoritative server state + a tiny event bus.
// The client NEVER simulates game logic; it only stores what the server
// sends and interpolates/renders it.
import type {
  TickUpdate, SelfState, EntityView, GroundItemView, ObjectView,
  Bonuses, ChatMsg,
} from '../shared/types.js';
import type {
  ItemDef, NpcDef, ObjectDef, SpellDef, PrayerDef, QuestDef, TileData, Recipe,
} from '../shared/data.js';
import type { DialogueView } from '../shared/protocol.js';

// ---------------- event bus ----------------
type Handler = (data?: any) => void;
const handlers = new Map<string, Set<Handler>>();

export function on(event: string, cb: Handler): void {
  let set = handlers.get(event);
  if (!set) handlers.set(event, (set = new Set()));
  set.add(cb);
}

export function emit(event: string, data?: unknown): void {
  const set = handlers.get(event);
  if (set) for (const cb of set) cb(data);
}

// ---------------- state ----------------
export interface BankState {
  open: boolean;
  tabs: { name: string; items: (import('../shared/types.js').ItemStack | null)[] }[];
  activeTab: number;
}

export interface ShopState {
  open: boolean;
  id: string;
  name: string;
  stock: (import('../shared/types.js').ItemStack | null)[];
  prices: number[];
  sellPrices: number[];
}

export type YouState = EntityView & { run: boolean; energy: number; special?: Record<string, unknown> };

export const S = {
  connected: false,
  loggedIn: false,
  // static defs (from init)
  itemDefs: {} as Record<string, ItemDef>,
  npcDefs: {} as Record<string, NpcDef>,
  objectDefs: {} as Record<string, ObjectDef>,
  spells: [] as SpellDef[],
  prayers: [] as PrayerDef[],
  questDefs: [] as QuestDef[],
  recipes: [] as Recipe[],
  map: null as TileData | null,
  staticObjects: [] as { id: string; x: number; y: number; z: number }[],
  // dynamic world state
  tickN: 0,
  you: null as YouState | null,
  ents: new Map<number, EntityView>(),
  ground: new Map<number, GroundItemView>(),
  objectStates: new Map<string, ObjectView>(), // key `${x},${y},${z}` — non-normal states near player
  // self / account state
  self: null as SelfState | null,
  combatLevel: 3,
  totalLevel: 0,
  questPoints: 0,
  equipBonuses: null as (Bonuses & { speed: number }) | null,
  questStates: {} as Record<string, number>,
  friends: [] as { name: string; online: boolean }[],
  ignores: [] as string[],
  clan: null as { name: string; members: { name: string; rank: string }[] } | null,
  settings: {} as Record<string, unknown>,
  // modals
  bank: null as BankState | null,
  shop: null as ShopState | null,
  dlg: null as DialogueView | null,
  // client-side interaction state
  pendingSpell: null as string | null, // spell id armed for click-to-cast
  useSlot: null as number | null, // inventory slot armed for "Use with..."
  musicTrack: null as string | null,
  musicPlaying: false,
};

export function objKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

// ---------------- message application ----------------
export function applyTick(t: TickUpdate): void {
  S.tickN = t.n;
  S.you = t.you;
  S.ents.clear();
  for (const e of t.ents) S.ents.set(e.id, e);
  // include self as an entity for rendering convenience
  S.ents.set(t.you.id, t.you);
  S.ground.clear();
  for (const g of t.ground) S.ground.set(g.uid, g);
  // object states: entries near the player not present any more revert to normal
  const near = new Set<string>();
  for (const o of t.objs) near.add(objKey(o.x, o.y, o.z));
  for (const key of [...S.objectStates.keys()]) {
    if (!near.has(key)) {
      const [x, y, z] = key.split(',').map(Number);
      const dx = x - t.you.x, dy = y - t.you.y, dz = z - t.you.z;
      if (Math.abs(dx) <= 34 && Math.abs(dy) <= 34 && dz === 0) S.objectStates.delete(key);
    }
  }
  for (const o of t.objs) S.objectStates.set(objKey(o.x, o.y, o.z), o);
  // chat lines ride along with the tick
  for (const c of t.chats) emit('chatline', c as ChatMsg);
  emit('tick', t);
}

export function itemName(id: string): string {
  const def = S.itemDefs[id];
  return def ? def.name : id;
}

export function resetForLogout(): void {
  S.loggedIn = false;
  S.you = null;
  S.ents.clear();
  S.ground.clear();
  S.objectStates.clear();
  S.bank = null;
  S.shop = null;
  S.dlg = null;
  S.pendingSpell = null;
  S.useSlot = null;
}

// Loads and validates the JSON content files into typed registries.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ItemDef, NpcDef, ObjectDef, Recipe, SpellDef, PrayerDef, QuestDef, ShopDef, MapData,
} from '../shared/data.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function load<T>(file: string): T {
  return JSON.parse(readFileSync(path.join(root, 'data', file), 'utf8')) as T;
}

export interface GameData {
  items: Record<string, ItemDef>;
  npcs: Record<string, NpcDef>;
  objects: Record<string, ObjectDef>;
  recipes: Recipe[];
  spells: SpellDef[];
  prayers: PrayerDef[];
  quests: QuestDef[];
  shops: Record<string, ShopDef>;
  maps: MapData[];           // by z level
}

export function loadGameData(): GameData {
  const items = load<Record<string, ItemDef>>('items.json');
  const npcs = load<Record<string, NpcDef>>('npcs.json');
  const objects = load<Record<string, ObjectDef>>('objects.json');
  const recipes = load<Recipe[]>('recipes.json');
  const spells = load<SpellDef[]>('spells.json');
  const prayers = load<PrayerDef[]>('prayers.json');
  const quests = load<QuestDef[]>('quests.json');
  const shops = load<Record<string, ShopDef>>('shops.json');
  const maps = [load<MapData>('map_surface.json'), load<MapData>('map_dungeon.json')];

  // Dynamic fire object (created by firemaking at runtime).
  if (!objects['fire']) {
    objects['fire'] = {
      name: 'Fire', examine: 'A crackling fire.', options: ['Cook'],
      kind: 'decor',
      render: { kind: 'fire', c1: '#e07020', c2: '#f0c040' },
    } as ObjectDef;
  }

  // Synthesize noted variants for every non-stackable, non-noted item.
  for (const [id, def] of Object.entries(items)) {
    if (def.stackable || def.notedFrom) continue;
    const nid = `${id}_noted`;
    if (!items[nid]) {
      items[nid] = {
        name: def.name, examine: def.examine, stackable: true,
        value: def.value, notedFrom: id, icon: def.icon,
      };
    }
  }

  // Referential integrity check (warn loudly, keep booting).
  const missing: string[] = [];
  const needItem = (id: string, ctx: string) => { if (!items[id]) missing.push(`${ctx}: item '${id}'`); };
  for (const [id, npc] of Object.entries(npcs)) {
    for (const d of npc.drops ?? []) needItem(d.item, `npc ${id}`);
    for (const l of npc.pickpocket?.loot ?? []) needItem(l.item, `npc ${id} pickpocket`);
    if (npc.shop && !shops[npc.shop]) missing.push(`npc ${id}: shop '${npc.shop}'`);
  }
  for (const r of recipes) {
    if (r.type === 'cook') { needItem(r.input, 'cook'); needItem(r.output, 'cook'); needItem(r.burnt, 'cook'); }
    else if (r.type === 'rune') { needItem(r.input, 'rune'); needItem(r.output, 'rune'); }
    else if (r.type === 'fire') needItem(r.input, 'fire');
    else {
      if ('inputs' in r) for (const k of Object.keys(r.inputs)) needItem(k, r.type);
      if ('bars' in r) for (const k of Object.keys(r.bars)) needItem(k, r.type);
      if ('consume' in r && r.consume) for (const k of Object.keys(r.consume)) needItem(k, r.type);
      needItem(r.output.item, r.type);
    }
  }
  for (const [id, shop] of Object.entries(shops)) for (const s of shop.stock) needItem(s.item, `shop ${id}`);
  for (const q of quests) for (const rw of q.rewards.items ?? []) needItem(rw.item, `quest ${q.id}`);

  if (missing.length) {
    console.warn('[data] missing references:\n  ' + missing.join('\n  '));
  }
  console.log(`[data] ${Object.keys(items).length} items, ${Object.keys(npcs).length} npcs, ` +
    `${Object.keys(objects).length} objects, ${recipes.length} recipes, ${spells.length} spells, ` +
    `${prayers.length} prayers, ${quests.length} quests, ${Object.keys(shops).length} shops`);
  return { items, npcs, objects, recipes, spells, prayers, quests, shops, maps };
}

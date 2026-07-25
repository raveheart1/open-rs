// Exact game formulas. These are canonical — server and client both use them.

// XP required for level L: floor( sum_{n=1}^{L-1} floor(n + 300 * 2^(n/7)) / 4 )
export function xpForLevel(level: number): number {
  let sum = 0;
  for (let n = 1; n <= level - 1; n++) {
    sum += Math.floor(n + 300 * Math.pow(2, n / 7));
  }
  return Math.floor(sum / 4);
}

export function levelForXp(xp: number): number {
  let level = 1;
  while (level < 99 && xp >= xpForLevel(level + 1)) level++;
  return level;
}

export interface CombatLevels {
  attack: number; strength: number; defence: number;
  ranged: number; magic: number; hitpoints: number; prayer: number;
}

export function combatLevel(l: CombatLevels): number {
  const base = 0.25 * (l.defence + l.hitpoints + Math.floor(l.prayer / 2));
  const melee = 0.325 * (l.attack + l.strength);
  const range = 0.325 * Math.floor((l.ranged * 3) / 2);
  const mage = 0.325 * Math.floor((l.magic * 3) / 2);
  return Math.floor(base + Math.max(melee, range, mage));
}

// Melee max hit. styleBonus: +3 aggressive, +1 controlled, 0 otherwise.
export function meleeMaxHit(strengthLevel: number, prayerMult: number, styleBonus: number, equipStrength: number): number {
  const effStr = Math.floor(strengthLevel * prayerMult) + styleBonus + 8;
  return Math.floor(0.5 + (effStr * (equipStrength + 64)) / 640);
}

// Ranged max hit uses the same shape with ranged level and ammo strength.
export function rangedMaxHit(rangedLevel: number, prayerMult: number, styleBonus: number, ammoStrength: number): number {
  const eff = Math.floor(rangedLevel * prayerMult) + styleBonus + 8;
  return Math.floor(0.5 + (eff * (ammoStrength + 64)) / 640);
}

export interface RollInput {
  attackLevel: number; prayerMult: number; styleBonus: number; equipBonus: number;
}

export function accuracyRolls(
  atk: { effectiveLevel: number; equipBonus: number },
  def: { effectiveLevel: number; equipBonus: number },
): { attackRoll: number; defenceRoll: number; hitChance: number } {
  const attackRoll = atk.effectiveLevel * (atk.equipBonus + 64);
  const defenceRoll = def.effectiveLevel * (def.equipBonus + 64);
  let hitChance: number;
  if (attackRoll > defenceRoll) {
    hitChance = 1 - (defenceRoll + 2) / (2 * (attackRoll + 1));
  } else {
    hitChance = attackRoll / (2 * (defenceRoll + 1));
  }
  return { attackRoll, defenceRoll, hitChance };
}

// Effective level from a level, prayer multiplier and attack-style bonus.
export function effectiveLevel(level: number, prayerMult: number, styleBonus: number): number {
  return Math.floor(level * prayerMult) + styleBonus + 8;
}

// Gathering: linear interpolation between low and high roll, rolled against 255.
export function gatherChance(low: number, high: number, level: number): number {
  return (low + ((high - low) * (level - 1)) / 98) / 255;
}

export function rollGather(low: number, high: number, level: number, rng: () => number = Math.random): boolean {
  return rng() * 255 < low + ((high - low) * (level - 1)) / 98;
}

// Uniform 0..maxHit inclusive; a 0 is a "blue splat" miss-with-style.
export function rollDamage(maxHit: number, rng: () => number = Math.random): number {
  return Math.floor(rng() * (maxHit + 1));
}

// Stack display: 1,234 / 10K / 2.1M
export function formatStack(qty: number): string {
  if (qty >= 10_000_000) return `${Math.floor(qty / 1_000_000)}M`;
  if (qty >= 1_000_000) return `${(qty / 1_000_000).toFixed(1)}M`;
  if (qty >= 100_000) return `${Math.floor(qty / 1000)}K`;
  if (qty >= 10_000) return `${(qty / 1000).toFixed(1)}K`;
  return `${qty}`;
}

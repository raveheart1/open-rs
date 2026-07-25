// Procedural item icons: chunky pixel-art silhouettes drawn on a 16x16
// grid, scaled up with smoothing off. Cached by icon recipe.
import type { IconSpec } from '../shared/data.js';

const cache = new Map<string, HTMLCanvasElement>();

type Pen = (x: number, y: number, w: number, h: number, color: string) => void;

function darker(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, ((n >> 16) & 255) - 52);
  const g = Math.max(0, ((n >> 8) & 255) - 52);
  const b = Math.max(0, (n & 255) - 52);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function lighter(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((n >> 16) & 255) + 40);
  const g = Math.min(255, ((n >> 8) & 255) + 40);
  const b = Math.min(255, (n & 255) + 40);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function renderIcon(spec: IconSpec, size = 32, cacheKey?: string): HTMLCanvasElement {
  const key = cacheKey ?? `${spec.shape}:${spec.c1}:${spec.c2 ?? ''}:${spec.c3 ?? ''}:${size}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const base = document.createElement('canvas');
  base.width = 16;
  base.height = 16;
  const g = base.getContext('2d')!;
  const c1 = spec.c1 || '#999999';
  const c2 = spec.c2 || darker(c1);
  const c3 = spec.c3 || lighter(c1);
  const out = darker(c1);
  const px: Pen = (x, y, w, h, color) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  // outlined rect helper
  const box = (x: number, y: number, w: number, h: number, fill: string) => {
    px(x - 1, y - 1, w + 2, h + 2, out);
    px(x, y, w, h, fill);
  };

  switch (spec.shape) {
    case 'sword':
    case 'dagger':
    case 'scimitar':
    case '2h': {
      const len = spec.shape === 'dagger' ? 7 : spec.shape === '2h' ? 12 : 10;
      // diagonal blade from top-right to bottom-left
      for (let i = 0; i < len; i++) {
        const x = 12 - i;
        const y = 2 + i;
        px(x, y, 2, 1, out);
        px(x, y - 1 < 0 ? 0 : y, 1, 1, i > len - 3 ? c3 : c1);
      }
      // guard + hilt
      px(1, 12, 5, 1, out);
      px(2, 12, 3, 1, c2);
      px(2, 13, 1, 2, out);
      px(2, 13, 1, 1, c2);
      if (spec.shape === 'scimitar') px(10, 1, 3, 2, c1); // curved tip
      break;
    }
    case 'axe': {
      px(6, 3, 2, 12, out);
      px(6, 4, 1, 11, c2); // handle
      box(7, 2, 6, 5, c1); // head
      px(12, 3, 2, 3, c3); // edge
      break;
    }
    case 'pick': {
      px(7, 4, 2, 12, out);
      px(7, 5, 1, 10, c2); // handle
      for (let i = 0; i < 6; i++) {
        px(3 + i, 3 - (i > 2 ? 1 : 0) + 0, 1, 2, c1);
        px(11 - i + 3, 3 - (i > 2 ? 1 : 0), 1, 2, c1);
      }
      px(3, 3, 10, 2, out);
      px(4, 3, 8, 1, c1);
      break;
    }
    case 'helmet':
    case 'medhelm': {
      box(4, 4, 8, 7, c1);
      px(4, 8, 8, 2, out);
      px(5, 8, 6, 1, '#222222'); // visor slit
      if (spec.shape === 'helmet') {
        px(7, 1, 2, 3, c3); // plume
        px(4, 11, 2, 3, c1);
        px(10, 11, 2, 3, c1);
      } else {
        px(5, 3, 6, 1, c3);
      }
      break;
    }
    case 'body':
    case 'chain':
    case 'robe': {
      box(4, 3, 8, 10, c1);
      px(2, 3, 2, 5, out);
      px(3, 4, 1, 4, c1); // sleeves
      px(12, 3, 2, 5, out);
      px(12, 4, 1, 4, c1);
      px(7, 3, 2, 2, out); // collar
      if (spec.shape === 'chain') {
        for (let y = 5; y < 12; y += 2) for (let x = 5; x < 11; x += 2) px(x, y, 1, 1, c3);
      }
      if (spec.shape === 'robe') {
        px(3, 13, 10, 2, out);
        px(4, 13, 8, 2, c1);
        px(7, 5, 2, 9, c2); // front trim
      }
      break;
    }
    case 'legs': {
      box(4, 3, 8, 4, c1);
      px(4, 7, 3, 8, out);
      px(5, 7, 2, 7, c1);
      px(9, 7, 3, 8, out);
      px(10, 7, 2, 7, c1);
      break;
    }
    case 'shield':
    case 'kite': {
      if (spec.shape === 'kite') {
        box(5, 2, 6, 9, c1);
        px(6, 11, 4, 2, out);
        px(7, 11, 2, 2, c1);
      } else {
        box(4, 4, 8, 7, c1);
        px(5, 11, 6, 2, out);
        px(6, 11, 4, 1, c1);
      }
      px(7, 5, 2, 4, c3); // boss
      break;
    }
    case 'bow': {
      for (let i = 0; i < 11; i++) {
        const y = 2 + i;
        const x = 8 + Math.round(3 * Math.sin((i / 10) * Math.PI));
        px(x, y, 1, 1, c1);
      }
      px(8, 2, 1, 11, c3); // string
      px(9, 7, 5, 1, out); // arrow
      px(13, 6, 2, 1, c2);
      break;
    }
    case 'arrow': {
      for (let i = 0; i < 10; i++) px(3 + i, 10 - i, 1, 1, c2);
      px(11, 2, 2, 2, c1); // head
      px(2, 10, 2, 1, c3);
      px(3, 11, 1, 2, c3); // fletch
      break;
    }
    case 'staff': {
      px(7, 4, 2, 12, out);
      px(7, 5, 1, 10, c2);
      box(5, 1, 5, 4, c1); // orb
      px(7, 2, 1, 1, c3);
      break;
    }
    case 'hat': {
      box(4, 8, 8, 5, c1);
      px(2, 12, 12, 2, out);
      px(3, 12, 10, 1, c1); // brim
      px(6, 8, 4, 2, c2);
      break;
    }
    case 'fish':
    case 'rawfish': {
      box(3, 6, 8, 4, c1);
      px(11, 5, 3, 1, c1);
      px(11, 10, 3, 1, c1);
      px(13, 6, 1, 4, c1); // tail
      px(4, 7, 1, 1, '#111111'); // eye
      if (spec.shape === 'rawfish') px(6, 7, 3, 2, lighter(c1));
      break;
    }
    case 'log': {
      box(2, 6, 12, 5, c1);
      px(2, 6, 2, 5, c3); // cut end
      px(3, 7, 1, 3, c2);
      for (let x = 5; x < 13; x += 3) px(x, 6, 1, 5, c2);
      break;
    }
    case 'ore':
    case 'rock':
    case 'essence': {
      box(4, 6, 8, 7, c1);
      px(3, 8, 2, 4, c1);
      px(11, 7, 2, 4, c1);
      px(6, 7, 3, 2, c3);
      if (spec.shape === 'ore') px(8, 10, 2, 2, c2);
      break;
    }
    case 'bar': {
      px(3, 9, 10, 4, out);
      px(4, 9, 8, 3, c1);
      px(5, 7, 6, 2, out);
      px(5, 7, 6, 1, c3); // trapezoid ingot
      break;
    }
    case 'rune': {
      box(4, 4, 8, 8, c2); // stone disc
      px(5, 5, 6, 6, c1);
      px(7, 6, 2, 4, c3); // glyph stroke
      px(6, 7, 4, 1, c3);
      break;
    }
    case 'bone': {
      px(4, 7, 8, 2, c1);
      px(3, 6, 2, 2, c1);
      px(3, 8, 2, 2, c1);
      px(11, 6, 2, 2, c1);
      px(11, 8, 2, 2, c1);
      px(4, 7, 8, 1, c3);
      break;
    }
    case 'food': {
      box(4, 6, 8, 6, c1); // meat chunk
      px(11, 4, 3, 2, c3); // bone sticking out
      px(13, 3, 2, 2, c3);
      px(6, 7, 2, 2, c2);
      break;
    }
    case 'coin': {
      box(5, 5, 7, 7, c1);
      px(6, 6, 5, 5, c1);
      px(7, 7, 2, 3, c2); // 'c' mark
      px(6, 5, 3, 1, c3);
      break;
    }
    case 'gem': {
      px(5, 3, 6, 2, out);
      px(4, 5, 8, 3, out);
      px(6, 8, 4, 2, out);
      px(7, 10, 2, 2, out);
      px(5, 4, 6, 2, c3);
      px(5, 6, 6, 2, c1);
      px(6, 8, 4, 1, c1);
      px(7, 9, 2, 2, c2);
      break;
    }
    case 'hide':
    case 'leather': {
      box(3, 4, 10, 8, c1);
      px(2, 3, 3, 3, c1);
      px(11, 3, 3, 3, c1);
      px(5, 6, 6, 4, c2);
      break;
    }
    case 'tool': {
      px(4, 4, 2, 10, out);
      px(4, 5, 1, 8, c2);
      box(4, 2, 8, 3, c1); // hammer-ish head
      break;
    }
    case 'potion': {
      px(7, 2, 2, 2, out);
      px(7, 2, 2, 1, c2); // cork
      box(5, 4, 6, 9, '#c8c8d8'); // vial
      px(6, 8, 4, 4, c1); // liquid
      px(6, 5, 1, 2, '#ffffff');
      break;
    }
    case 'key': {
      box(3, 3, 5, 5, c1); // bow
      px(4, 4, 3, 3, c2);
      px(7, 6, 7, 2, c1); // shaft
      px(11, 8, 2, 2, c1);
      px(13, 8, 1, 3, c1); // teeth
      break;
    }
    case 'quest': {
      box(4, 3, 8, 10, c2); // scroll
      px(5, 4, 6, 8, '#d8c890');
      px(6, 6, 4, 1, c1);
      px(6, 8, 4, 1, c1);
      px(6, 10, 3, 1, c1);
      break;
    }
    case 'book': {
      box(3, 3, 10, 10, c1);
      px(7, 3, 1, 10, c2); // spine
      px(4, 5, 2, 1, c3);
      px(9, 5, 2, 1, c3);
      break;
    }
    case 'feather': {
      for (let i = 0; i < 9; i++) px(4 + i, 11 - i, 2, 1, c1);
      for (let i = 0; i < 9; i++) px(4 + i, 12 - i, 1, 1, c3);
      px(3, 12, 2, 1, c2);
      break;
    }
    case 'string': {
      px(4, 4, 8, 8, out);
      px(5, 5, 6, 6, c1); // ball of wool
      px(5, 7, 6, 1, c2);
      px(7, 5, 1, 6, c2);
      px(10, 12, 4, 1, c1);
      break;
    }
    case 'shaft': {
      px(3, 7, 10, 2, out);
      px(3, 7, 10, 1, c1);
      px(12, 6, 2, 3, c2);
      break;
    }
    case 'amulet': {
      px(4, 2, 8, 1, c2);
      px(3, 3, 1, 4, c2);
      px(12, 3, 1, 4, c2); // cord
      box(6, 7, 4, 5, c1); // pendant
      px(7, 8, 2, 2, c3);
      break;
    }
    case 'ring': {
      px(5, 5, 7, 7, out);
      px(6, 6, 5, 5, c1);
      g.clearRect(7, 7, 3, 3); // hole
      px(9, 3, 3, 3, c3); // gem
      break;
    }
    case 'cape': {
      px(5, 2, 6, 2, c2);
      box(4, 4, 8, 10, c1);
      px(6, 4, 1, 10, c2);
      px(9, 4, 1, 10, c2);
      break;
    }
    case 'boots': {
      box(3, 5, 4, 7, c1);
      box(9, 5, 4, 7, c1);
      px(3, 11, 5, 2, c1);
      px(9, 11, 5, 2, c1);
      break;
    }
    case 'gloves': {
      box(3, 6, 4, 6, c1);
      box(9, 6, 4, 6, c1);
      px(4, 4, 2, 3, c1);
      px(10, 4, 2, 3, c1);
      break;
    }
    case 'crate': {
      box(3, 4, 10, 9, c1);
      px(3, 8, 10, 1, c2);
      px(7, 4, 1, 9, c2);
      break;
    }
    case 'egg': {
      box(5, 4, 6, 9, c1);
      px(6, 5, 4, 7, c3);
      break;
    }
    case 'misc':
    default: {
      box(4, 4, 8, 8, c1);
      px(6, 6, 4, 4, c2);
      px(7, 7, 2, 2, c3);
      break;
    }
  }

  const out2 = document.createElement('canvas');
  out2.width = size;
  out2.height = size;
  const ctx2 = out2.getContext('2d')!;
  ctx2.imageSmoothingEnabled = false;
  ctx2.drawImage(base, 0, 0, size, size);
  cache.set(key, out2);
  return out2;
}

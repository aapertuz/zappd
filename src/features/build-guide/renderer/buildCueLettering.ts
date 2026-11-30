import type { BuildPlacementBatch } from './types';

export function formatBuildGroupLabel({
  label,
  tracks,
}: Extract<BuildPlacementBatch, { kind: 'group' }>): string {
  return `${label} ×${tracks.length}`;
}

type Point = { readonly x: number; readonly y: number };
type Stroke = readonly Point[];
type Glyph = { readonly advance: number; readonly strokes: readonly Stroke[] };

function glyph(advance: number, ...strokes: string[]): Glyph {
  return {
    advance,
    strokes: strokes.map((stroke) =>
      stroke
        .split(' ')
        .map((point) => ({ x: Number(point.charAt(0)), y: Number(point.charAt(1)) })),
    ),
  };
}

const glyphs: ReadonlyMap<string, Glyph> = new Map(
  Object.entries({
    A: glyph(7, '07 30 67', '15 55'),
    B: glyph(7, '07 00 40 51 52 43 03', '43 54 55 46 36 07'),
    C: glyph(7, '61 50 20 01 05 27 57 66'),
    D: glyph(7, '07 00 30 51 62 65 56 37 07'),
    E: glyph(6, '50 00 07 57', '03 43'),
    F: glyph(6, '07 00 50', '03 43'),
    G: glyph(7, '61 50 20 01 05 27 57 66 64 34'),
    H: glyph(7, '00 07', '03 63', '60 67'),
    I: glyph(4, '00 30', '20 27', '07 37'),
    J: glyph(6, '50 55 47 17 05'),
    K: glyph(7, '00 07', '60 03 67'),
    L: glyph(6, '00 07 57'),
    M: glyph(9, '07 00 44 80 87'),
    N: glyph(7, '07 00 67 60'),
    O: glyph(7, '20 40 61 65 47 27 05 01 20'),
    P: glyph(7, '07 00 40 61 62 43 03'),
    Q: glyph(7, '20 40 61 65 47 27 05 01 20', '44 68'),
    R: glyph(7, '07 00 40 61 62 43 03', '33 67'),
    S: glyph(7, '61 50 20 01 02 13 54 65 56 47 17 06'),
    T: glyph(7, '00 60', '30 37'),
    U: glyph(7, '00 05 17 47 66 60'),
    V: glyph(7, '00 37 60'),
    W: glyph(9, '00 27 44 67 80'),
    X: glyph(7, '00 67', '60 07'),
    Y: glyph(7, '00 34 60', '34 37'),
    Z: glyph(7, '00 60 07 67'),
    a: glyph(6, '52 22 03 06 17 37 56 53', '52 56 57'),
    b: glyph(6, '00 07', '04 22 42 53 56 47 27 06'),
    c: glyph(6, '52 22 03 06 27 47 56'),
    d: glyph(6, '53 32 12 03 06 17 37 56', '50 57'),
    e: glyph(6, '05 54 53 42 22 03 06 27 47 56'),
    f: glyph(5, '17 11 30 40', '03 43'),
    g: glyph(6, '53 42 22 03 06 17 37 56', '52 58 49 19 08'),
    h: glyph(6, '00 07', '04 22 42 53 57'),
    i: glyph(3, '10 11', '13 17'),
    j: glyph(4, '30 31', '33 38 29 09'),
    k: glyph(6, '00 07', '52 04 57'),
    l: glyph(3, '10 17'),
    m: glyph(9, '02 07', '04 22 32 43 47', '44 62 72 83 87'),
    n: glyph(6, '02 07', '04 22 42 53 57'),
    o: glyph(6, '22 42 53 56 47 27 06 03 22'),
    p: glyph(6, '02 09', '04 22 42 53 56 47 27 06'),
    q: glyph(6, '53 42 22 03 06 17 37 56', '52 59'),
    r: glyph(5, '02 07', '04 22 42'),
    s: glyph(6, '52 22 03 04 45 56 47 17 06'),
    t: glyph(5, '11 16 27 47', '03 43'),
    u: glyph(6, '02 06 17 37 55', '52 57'),
    v: glyph(6, '02 27 52'),
    w: glyph(9, '02 27 44 67 82'),
    x: glyph(6, '02 57', '52 07'),
    y: glyph(6, '02 26 52 38 29 09'),
    z: glyph(6, '02 52 07 57'),
    0: glyph(7, '20 40 61 66 47 27 06 01 20'),
    1: glyph(5, '02 20 27', '07 47'),
    2: glyph(7, '01 20 40 61 62 07 67'),
    3: glyph(7, '01 20 40 61 62 43 23', '43 64 66 47 17 06'),
    4: glyph(7, '40 05 65', '50 57'),
    5: glyph(7, '60 00 03 43 64 66 47 17 06'),
    6: glyph(7, '50 30 11 04 06 27 47 66 64 43 23 04'),
    7: glyph(7, '00 60 27'),
    8: glyph(7, '20 40 61 62 43 23 02 01 20', '23 04 06 27 47 66 64 43'),
    9: glyph(7, '63 43 23 02 01 20 40 61 64 56 37 17'),
    '.': glyph(3, '16 17'),
    ',': glyph(3, '17 08'),
    '-': glyph(5, '04 44'),
    '+': glyph(6, '04 54', '22 26'),
    '/': glyph(6, '07 50'),
    '&': glyph(8, '67 12 11 20 40 51 52 04 06 17 37 66 74'),
    '(': glyph(4, '30 11 03 05 17 38'),
    ')': glyph(4, '00 21 33 35 27 08'),
    ':': glyph(3, '13 14', '16 17'),
    "'": glyph(3, '10 12'),
    '×': glyph(6, '03 57', '53 07'),
  }),
);

type Segment = { readonly end: Point; readonly length: number };
type MeasuredStroke = { readonly start: Point; readonly segments: readonly Segment[] };

type StrokeText = {
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly strokes: readonly MeasuredStroke[];
};

const SPACE = 3;
const LINE_HEIGHT = 12;
const GLYPH_HEIGHT = 9;

export function layoutStrokeText(text: string, maxWidth: number): StrokeText | null {
  const strokes: MeasuredStroke[] = [];
  let x = 0;
  let y = 0;
  let width = 0;
  let length = 0;

  function nextLine() {
    x = 0;
    y += LINE_HEIGHT;
  }
  for (const word of text.trim().split(/\s+/u)) {
    const letters = [];
    let wordWidth = 0;
    for (const character of word) {
      const letter = glyphs.get(character);
      if (letter === undefined) return null;
      letters.push(letter);
      wordWidth += letter.advance;
    }

    if (x > 0) {
      if (x + SPACE + wordWidth <= maxWidth) x += SPACE;
      else nextLine();
    }
    for (const { advance, strokes: letterStrokes } of letters) {
      if (x > 0 && x + advance > maxWidth) nextLine();
      for (const stroke of letterStrokes) {
        const [first, ...points] = stroke;
        if (first === undefined) continue;
        const start = { x: x + first.x, y: y + first.y };
        let previous = start;
        const segments = points.map((point) => {
          const end = { x: x + point.x, y: y + point.y };
          const distance = Math.hypot(end.x - previous.x, end.y - previous.y);
          previous = end;
          length += distance;
          return { end, length: distance };
        });
        strokes.push({ start, segments });
      }
      x += advance;
      width = Math.max(width, x);
    }
  }

  return { width, height: y + GLYPH_HEIGHT, length, strokes };
}

export function drawStrokeText({ strokes, length }: StrokeText, progress: number): string {
  const path: string[] = [];
  let remaining = progress >= 1 ? Infinity : length * progress;
  for (const { start, segments } of strokes) {
    if (remaining <= 0) break;
    path.push(`M ${start.x} ${start.y}`);
    let previous = start;
    for (const { end, length: distance } of segments) {
      if (remaining <= 0) break;
      if (remaining < distance) {
        const fraction = remaining / distance;
        const x = previous.x + (end.x - previous.x) * fraction;
        const y = previous.y + (end.y - previous.y) * fraction;
        path.push(`L ${x} ${y}`);
      } else {
        path.push(`L ${end.x} ${end.y}`);
      }
      remaining -= distance;
      previous = end;
    }
  }

  return path.join(' ');
}

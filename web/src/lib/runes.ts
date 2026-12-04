type Stroke = [number, number][];

export const RUNES: Stroke[][] = [
  [[[0.3, 0], [0.3, 1]], [[0.3, 0.15], [0.75, 0]], [[0.3, 0.42], [0.75, 0.27]]],
  [[[0.25, 1], [0.25, 0], [0.75, 0.28], [0.75, 1]]],
  [[[0.3, 0], [0.3, 1]], [[0.3, 0.28], [0.72, 0.5], [0.3, 0.72]]],
  [[[0.3, 0], [0.3, 1]], [[0.3, 0], [0.72, 0.22]], [[0.3, 0.3], [0.72, 0.52]]],
  [[[0.3, 0], [0.3, 1]], [[0.3, 0], [0.72, 0.25], [0.3, 0.5], [0.72, 1]]],
  [[[0.72, 0], [0.3, 0.5], [0.72, 1]]],
  [[[0.2, 0], [0.8, 1]], [[0.8, 0], [0.2, 1]]],
  [[[0.3, 0], [0.3, 1]], [[0.3, 0], [0.72, 0.25], [0.3, 0.5]]],
  [[[0.25, 0], [0.25, 1]], [[0.75, 0], [0.75, 1]], [[0.25, 0.35], [0.75, 0.65]]],
  [[[0.5, 0], [0.5, 1]], [[0.25, 0.32], [0.75, 0.62]]],
  [[[0.5, 0], [0.5, 1]], [[0.2, 0.32], [0.5, 0], [0.8, 0.32]]],
  [[[0.5, 0], [0.5, 1]], [[0.2, 0], [0.5, 0.36], [0.8, 0]]],
  [[[0.72, 0], [0.3, 0.36], [0.72, 0.64], [0.3, 1]]],
  [[[0.25, 1], [0.75, 0.42], [0.5, 0.12], [0.25, 0.42], [0.75, 1]]],
  [[[0.25, 0], [0.25, 1]], [[0.75, 0], [0.75, 1]], [[0.25, 0], [0.75, 0.5], [0.25, 1]]],
  [[[0.3, 0], [0.3, 1]], [[0.3, 0.5], [0.72, 0.2]], [[0.3, 0.5], [0.72, 0.8]]],
];

export function drawRune(ctx: CanvasRenderingContext2D, index: number, x: number, y: number, size: number): void {
  const rune = RUNES[((index % RUNES.length) + RUNES.length) % RUNES.length];
  ctx.beginPath();
  for (const stroke of rune) {
    stroke.forEach(([px, py], i) => {
      const sx = x + px * size * 0.6;
      const sy = y + py * size;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
  }
  ctx.stroke();
}

export function runePath(index: number, size: number): string {
  const rune = RUNES[((index % RUNES.length) + RUNES.length) % RUNES.length];
  return rune.map((stroke) => stroke.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${(px * size * 0.6).toFixed(1)} ${(py * size).toFixed(1)}`).join(' ')).join(' ');
}

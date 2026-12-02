export const CANVAS_WIDTH = 1600;
export const CANVAS_HEIGHT = 1040;
export const PAPER_BACKGROUND = '#FFFFFF';

export interface StrokePoint {
  x: number;
  y: number;
  radius: number;
  color: string;
}

/**
 * Fills the canvas with crisp archival white so JPG exports never have black transparency.
 */
export function clearPaintingCanvas(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PAPER_BACKGROUND;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

/**
 * Draws a filled circle at (x, y) with radius r.
 */
export function drawBrushCap(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.5, radius), 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draws a smooth, variable-width tangent-bridged stroke segment between two points.
 * Prevents gaps or beaded artifacts even when line width swells from 1 px to 100 px.
 */
export function drawVariableSegment(
  ctx: CanvasRenderingContext2D,
  from: StrokePoint,
  to: StrokePoint
): void {
  const r0 = Math.max(0.5, from.radius);
  const r1 = Math.max(0.5, to.radius);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);

  ctx.fillStyle = to.color;

  if (dist < 0.01 || dist <= Math.abs(r1 - r0)) {
    drawBrushCap(ctx, to.x, to.y, r1, to.color);
    return;
  }

  const ux = dx / dist;
  const uy = dy / dist;
  const sinPhi = Math.max(-1, Math.min(1, (r0 - r1) / dist));
  const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));

  const nxL = ux * sinPhi - uy * cosPhi;
  const nyL = uy * sinPhi + ux * cosPhi;
  const nxR = ux * sinPhi + uy * cosPhi;
  const nyR = uy * sinPhi - ux * cosPhi;

  ctx.beginPath();
  ctx.moveTo(from.x + r0 * nxL, from.y + r0 * nyL);
  ctx.lineTo(to.x + r1 * nxL, to.y + r1 * nyL);
  ctx.lineTo(to.x + r1 * nxR, to.y + r1 * nyR);
  ctx.lineTo(from.x + r0 * nxR, from.y + r0 * nyR);
  ctx.closePath();
  ctx.fill();

  // Round endpoint cap
  drawBrushCap(ctx, to.x, to.y, r1, to.color);
}

/**
 * Generates balanced non-overlapping starting coordinates when a new line starts after silence.
 * Uses a low-discrepancy Halton-like sequence so strokes naturally compose across the canvas.
 */
export function getNextLineOrigin(lineIndex: number): { x: number; y: number } {
  if (lineIndex <= 1) {
    return { x: CANVAS_WIDTH * 0.5, y: CANVAS_HEIGHT * 0.5 };
  }

  const halton = (idx: number, base: number) => {
    let f = 1;
    let r = 0;
    let i = idx;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  };

  const hx = halton(lineIndex + 2, 2);
  const hy = halton(lineIndex + 2, 3);
  const marginX = CANVAS_WIDTH * 0.16;
  const marginY = CANVAS_HEIGHT * 0.16;

  return {
    x: marginX + hx * (CANVAS_WIDTH - marginX * 2),
    y: marginY + hy * (CANVAS_HEIGHT - marginY * 2),
  };
}

/**
 * Exports the painting canvas as a high-quality JPEG download.
 */
export function downloadCanvasAsJpg(canvas: HTMLCanvasElement, filenamePrefix = 'voxcanvas'): void {
  // Composite onto a guaranteed white canvas in case of any browser quirk
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height;
  const exportCtx = exportCanvas.getContext('2d');
  if (!exportCtx) return;

  exportCtx.fillStyle = PAPER_BACKGROUND;
  exportCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  exportCtx.drawImage(canvas, 0, 0);

  const dataUrl = exportCanvas.toDataURL('image/jpeg', 0.95);
  const link = document.createElement('a');
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  link.download = `${filenamePrefix}-${timestamp}.jpg`;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

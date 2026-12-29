/**
 * Smart PDF Night Mode post-processor:
 * Samples saturation of a rendered canvas page.
 * - Low-saturation monochrome text/scanned pages are cleanly inverted to soft dark paper.
 * - High-saturation color figures/anatomy plates skip destructive full inversion and instead
 *   receive gentle luminance dimming so histological stains & diagram colors remain faithful.
 */
export function applySmartDarkToCanvas(
  canvas: HTMLCanvasElement,
  paperRgb: [number, number, number] = [30, 33, 40],
  inkRgb: [number, number, number] = [229, 231, 235]
): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return;

  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;

  // Step 1: fast stride sample to detect whether the page contains significant color imagery
  let sampled = 0;
  let colorful = 0;
  const stride = Math.max(16, Math.floor(d.length / 4000) * 4);
  for (let i = 0; i < d.length; i += stride) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 20 ? (max - min) / max : 0;
    sampled++;
    if (sat > 0.22 && max > 40) colorful++;
  }
  const hasRichColor = sampled > 0 && colorful / sampled > 0.04;

  // Step 2: selectively transform background/monochrome pixels while protecting rich colors
  const [pr, pg, pb] = paperRgb;
  const [ir, ig, ib] = inkRgb;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 12 ? (max - min) / max : 0;

    if (hasRichColor && sat > 0.16) {
      // Preserve true hue of anatomy/histology diagrams with slight dimming
      d[i] = Math.round(r * 0.9);
      d[i + 1] = Math.round(g * 0.9);
      d[i + 2] = Math.round(b * 0.9);
      continue;
    }

    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const t = 1 - lum; // white(1)->paper(0), black(0)->ink(1)
    d[i] = Math.round(pr + (ir - pr) * t);
    d[i + 1] = Math.round(pg + (ig - pg) * t);
    d[i + 2] = Math.round(pb + (ib - pb) * t);
  }
  ctx.putImageData(img, 0, 0);
}

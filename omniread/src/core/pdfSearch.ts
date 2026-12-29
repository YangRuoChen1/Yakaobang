import type { PDFDocumentProxy } from "pdfjs-dist";
import type { NormalizedRect } from "../types/schema";

export interface PdfSearchHit {
  physicalPage: number;
  snippet: string;
  rect: NormalizedRect;
}

/**
 * Scans all pages of a PDF.js document for keyword matches (case-insensitive)
 * and returns normalized bounding rects for batch highlighting & scroll heatmap.
 */
export async function searchPdfAllPages(
  pdfDoc: PDFDocumentProxy,
  query: string,
  maxHits = 80
): Promise<PdfSearchHit[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: PdfSearchHit[] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    for (const raw of content.items) {
      if (!("str" in raw)) continue;
      const str = String(raw.str || "");
      if (!str.toLowerCase().includes(q)) continue;
      const tx = raw.transform; // [a,b,c,d,e,f]
      const x = Math.max(0, Math.min(0.95, tx[4] / vp.width));
      const heightPx = Math.max(10, Math.abs(tx[3] || raw.height || 12));
      const widthPx = Math.max(20, raw.width || 60);
      const y = Math.max(0, Math.min(0.96, 1 - (tx[5] + heightPx) / vp.height));
      hits.push({
        physicalPage: p,
        snippet: str.trim().slice(0, 100),
        rect: {
          x,
          y,
          w: Math.max(0.05, Math.min(0.95 - x, widthPx / vp.width)),
          h: Math.max(0.02, Math.min(0.12, (heightPx * 1.25) / vp.height))
        }
      });
      if (hits.length >= maxHits) return hits;
    }
  }
  return hits;
}

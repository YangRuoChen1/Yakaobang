/**
 * Generates a valid, self-contained 3-page interactive sample PDF in pure TypeScript.
 * Lets users try highlights, page offset, smart dark mode, and bidirectional links in 60s
 * with zero network dependency.
 */
function escPdf(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function buildSamplePdfBytes(): Uint8Array {
  const pagesContent: string[] = [
    [
      "BT /F1 20 Tf 50 740 Td (OmniRead Interactive Sample PDF - Page 1/3) Tj ET",
      "BT /F1 12 Tf 50 700 Td (1. Local-First & Non-Destructive Sidecar Architecture) Tj ET",
      "BT /F1 11 Tf 50 676 Td (Your original PDF file is never mutated. All highlights, notes, and) Tj ET",
      "BT /F1 11 Tf 50 658 Td (FSRS flashcards are stored as open JSON + Markdown sidecar files) Tj ET",
      "BT /F1 11 Tf 50 640 Td (anchored by a fast 3-chunk SHA-256 content fingerprint.) Tj ET",
      "BT /F1 12 Tf 50 600 Td (Try selecting this sentence and click Highlight in the top bar!) Tj ET",
      "BT /F1 11 Tf 50 568 Td (Hyphenation cleaner test: electro-cardiogram and cardio-vascular) Tj ET",
      "0.15 0.45 0.85 rg 50 470 120 60 re f",
      "0.88 0.25 0.35 rg 190 470 120 60 re f",
      "0.12 0.65 0.38 rg 330 470 120 60 re f",
      "0 0 0 rg BT /F1 10 Tf 50 450 Td (Color preservation blocks: toggle Smart Dark to inspect true hues.) Tj ET"
    ].join("\n"),
    [
      "BT /F1 20 Tf 50 740 Td (Pathophysiology Reading Demo - Page 2/3) Tj ET",
      "BT /F1 12 Tf 50 700 Td (Hyperkalemia & ECG Changes) Tj ET",
      "BT /F1 11 Tf 50 676 Td (Earliest characteristic ECG finding in hyperkalemia is peaked T waves) Tj ET",
      "BT /F1 11 Tf 50 658 Td ((tent-shaped T waves) caused by accelerated phase-3 repolarization.) Tj ET",
      "BT /F1 11 Tf 50 632 Td (Emergency cardioprotection: 10% calcium gluconate IV stabilizes the) Tj ET",
      "BT /F1 11 Tf 50 614 Td (myocardial resting membrane threshold potential immediately.) Tj ET",
      "BT /F1 12 Tf 50 572 Td (Try setting Page Offset = 1 in the topbar to shift Book Page numbers.) Tj ET"
    ].join("\n"),
    [
      "BT /F1 20 Tf 50 740 Td (Bidirectional Link & Undo/Redo - Page 3/3) Tj ET",
      "BT /F1 11 Tf 50 700 Td (Every highlight and page note shares the same atomic BlockID.) Tj ET",
      "BT /F1 11 Tf 50 682 Td (Click any card in the right-hand Outline panel to jump straight back) Tj ET",
      "BT /F1 11 Tf 50 664 Td (to this exact page with a soft pulse highlight animation.) Tj ET",
      "BT /F1 11 Tf 50 630 Td (Use Back / Forward buttons for Jump History navigation stack.) Tj ET",
      "BT /F1 11 Tf 50 600 Td (Use Undo / Redo (Ctrl+Z / Ctrl+Y) to revert any annotation safely.) Tj ET"
    ].join("\n")
  ];

  // Objects:
  // 1: Catalog, 2: Pages, 3: Font(Helvetica), 4..6: Page dicts, 7..9: Content streams
  const objects: string[] = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj");
  objects.push("2 0 obj\n<< /Type /Pages /Kids [4 0 R 5 0 R 6 0 R] /Count 3 >>\nendobj");
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj");

  for (let i = 0; i < 3; i++) {
    const pageObjNum = 4 + i;
    const contentObjNum = 7 + i;
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj`
    );
  }
  for (let i = 0; i < 3; i++) {
    const contentObjNum = 7 + i;
    const stream = pagesContent[i].replace(/\\/g, "\\\\");
    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`
    );
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + "\n";
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  void escPdf;
  return new TextEncoder().encode(pdf);
}

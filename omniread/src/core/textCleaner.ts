/**
 * Smart text cleaner for PDF copy/highlight excerpts:
 * - Joins cross-line hyphens (e.g., "electro-\ncardiogram" -> "electrocardiogram")
 * - Unwraps unnecessary hard line breaks inside prose paragraphs
 * - Preserves numbered/bulleted lists, headings, code blocks, and LaTeX display math
 */
export function cleanExtractedText(raw: string): string {
  if (!raw) return "";
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ");
  const lines = normalized.split("\n");
  const out: string[] = [];

  const isStructural = (line: string): boolean => {
    const t = line.trim();
    if (!t) return true;
    if (/^(\d+[.)、]|[-*•+])\s+/.test(t)) return true;
    if (/^(#{1,6}\s|```|\$\$|\\\[)/.test(t)) return true;
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i].trimEnd();
    if (!cur.trim()) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (out.length === 0 || out[out.length - 1] === "" || isStructural(cur)) {
      out.push(cur.trimStart());
      continue;
    }
    const prev = out[out.length - 1];
    if (isStructural(prev)) {
      out.push(cur.trimStart());
      continue;
    }
    if (/[A-Za-z]-$/.test(prev) && /^[a-z]/.test(cur.trimStart())) {
      out[out.length - 1] = prev.slice(0, -1) + cur.trimStart();
    } else if (/[\u4e00-\u9fa5]$/.test(prev) && /^[\u4e00-\u9fa5]/.test(cur.trimStart())) {
      out[out.length - 1] = prev + cur.trimStart();
    } else {
      out[out.length - 1] = `${prev} ${cur.trimStart()}`;
    }
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

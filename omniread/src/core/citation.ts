export interface CitationMeta {
  id: string;
  doi?: string;
  pmid?: string;
  title: string;
  authors: string[];
  year: string;
  journal?: string;
}

export async function lookupCitationByIdentifier(raw: string): Promise<CitationMeta> {
  const clean = raw.trim();
  const isPmid = /^\d{6,10}$/.test(clean);
  if (isPmid) {
    const res = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(clean)}&retmode=json`
    );
    if (!res.ok) throw new Error(`PubMed HTTP ${res.status}`);
    const data = await res.json();
    const rec = data?.result?.[clean];
    if (!rec) throw new Error("未找到对应 PMID 文献");
    return {
      id: `pmid_${clean}`,
      pmid: clean,
      title: String(rec.title || "").replace(/\.$/, ""),
      authors: Array.isArray(rec.authors) ? rec.authors.map((a: { name?: string }) => a.name || "").filter(Boolean) : [],
      year: String(rec.pubdate || "").slice(0, 4),
      journal: String(rec.fulljournalname || rec.source || "")
    };
  }

  // DOI via Crossref API
  const doi = clean.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  if (!res.ok) throw new Error(`Crossref HTTP ${res.status}`);
  const data = await res.json();
  const msg = data?.message;
  if (!msg) throw new Error("未找到对应 DOI 文献");
  const title = Array.isArray(msg.title) ? String(msg.title[0] || "") : String(msg.title || "");
  const authors = Array.isArray(msg.author)
    ? msg.author.map((a: { given?: string; family?: string }) => `${a.family || ""} ${a.given || ""}`.trim()).filter(Boolean)
    : [];
  const year = String(msg.issued?.["date-parts"]?.[0]?.[0] || "");
  const journal = Array.isArray(msg["container-title"]) ? String(msg["container-title"][0] || "") : "";
  return {
    id: `doi_${doi.replace(/\W+/g, "_")}`,
    doi,
    title,
    authors,
    year,
    journal
  };
}

export function formatBibTeX(meta: CitationMeta): string {
  const key = (meta.authors[0]?.split(/\s+/)[0] || "ref").replace(/\W+/g, "") + (meta.year || "nd");
  return [
    `@article{${key},`,
    `  title = {${meta.title}},`,
    `  author = {${meta.authors.join(" and ")}},`,
    meta.journal ? `  journal = {${meta.journal}},` : "",
    meta.year ? `  year = {${meta.year}},` : "",
    meta.doi ? `  doi = {${meta.doi}},` : "",
    meta.pmid ? `  pmid = {${meta.pmid}},` : "",
    `}`
  ].filter(Boolean).join("\n");
}

export function formatRIS(meta: CitationMeta): string {
  const lines = ["TY  - JOUR", `TI  - ${meta.title}`];
  meta.authors.forEach((a) => lines.push(`AU  - ${a}`));
  if (meta.journal) lines.push(`JO  - ${meta.journal}`);
  if (meta.year) lines.push(`PY  - ${meta.year}`);
  if (meta.doi) lines.push(`DO  - ${meta.doi}`);
  lines.push("ER  - ");
  return lines.join("\n");
}

import type { PageOffsetConfig, PageLabelRule } from "../types/schema";

function toRoman(num: number): string {
  if (num <= 0) return String(num);
  const pairs: Array<[number, string]> = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]
  ];
  let n = num;
  let out = "";
  for (const [val, sym] of pairs) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

function toAlpha(num: number): string {
  if (num <= 0) return String(num);
  let n = num;
  let out = "";
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

function formatByRule(rule: PageLabelRule, physicalPage: number): string {
  const val = rule.startValue + (physicalPage - rule.startPhysicalPage);
  const prefix = rule.prefix ?? "";
  switch (rule.style) {
    case "decimal":
      return prefix + String(val);
    case "roman_upper":
      return prefix + toRoman(val);
    case "roman_lower":
      return prefix + toRoman(val).toLowerCase();
    case "alpha_upper":
      return prefix + toAlpha(val);
    case "alpha_lower":
      return prefix + toAlpha(val).toLowerCase();
    case "none":
      return prefix;
  }
}

export function getLogicalPageLabel(physicalPage: number, config: PageOffsetConfig): string {
  if (config.source === "pdf_native" && config.rules.length > 0) {
    const sorted = [...config.rules].sort((a, b) => a.startPhysicalPage - b.startPhysicalPage);
    let active: PageLabelRule | null = null;
    for (const r of sorted) {
      if (r.startPhysicalPage <= physicalPage) active = r;
      else break;
    }
    if (active) return formatByRule(active, physicalPage);
  }
  const logical = physicalPage - config.manualOffset;
  return logical >= 1 ? String(logical) : `p${physicalPage}`;
}

export function resolvePhysicalPageInput(raw: string, config: PageOffsetConfig, maxPages: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^p\d+$/i.test(trimmed)) {
    const p = Number(trimmed.slice(1));
    return p >= 1 && p <= maxPages ? p : null;
  }
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    const shifted = num + config.manualOffset;
    if (config.source === "manual" && shifted >= 1 && shifted <= maxPages) return shifted;
    if (num >= 1 && num <= maxPages) return num;
  }
  const lower = trimmed.toLowerCase();
  for (let p = 1; p <= maxPages; p++) {
    if (getLogicalPageLabel(p, config).toLowerCase() === lower) return p;
  }
  return null;
}

export function defaultPageOffset(): PageOffsetConfig {
  return {
    schemaVersion: 1,
    source: "manual",
    rules: [],
    manualOffset: 0,
    updatedAt: Date.now()
  };
}

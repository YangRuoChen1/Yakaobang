export interface DictEntry {
  term: string;
  zh: string;
  note?: string;
}

const BUILTIN_MEDICAL_DICT: DictEntry[] = [
  { term: "hyperkalemia", zh: "高钾血症", note: "ECG 早期呈 T 波高尖，护心首选 10% 葡萄糖酸钙" },
  { term: "hypokalemia", zh: "低钾血症", note: "常见 U 波明显、ST 段压低、T 波低平或倒置" },
  { term: "electrocardiogram", zh: "心电图 (ECG)", note: "标准纸速 25mm/s（1大格=0.20s），定标 10mm/mV" },
  { term: "repolarization", zh: "复极化", note: "动作电位 3 期钾离子外流是复极主要机制" },
  { term: "ischemia", zh: "缺血", note: "心肌缺血可引起 ST 段压低或抬高及 T 波倒置" },
  { term: "infarction", zh: "梗死", note: "病理性 Q 波 + 弓背向上 ST 段抬高提示急性透壁性心梗" },
  { term: "shock", zh: "休克", note: "有效循环血量锐减导致组织微循环灌注不足" },
  { term: "acidosis", zh: "酸中毒", note: "动脉血 pH < 7.35" },
  { term: "alkalosis", zh: "碱中毒", note: "动脉血 pH > 7.45" },
  { term: "preload", zh: "前负荷", note: "心室舒张末期容积/压力（容量负荷）" },
  { term: "afterload", zh: "后负荷", note: "心室收缩射血时遇到的阻力（压力负荷）" },
  { term: "edema", zh: "水肿", note: "组织间隙过量液体积聚" },
  { term: "thrombosis", zh: "血栓形成", note: "Virchow 三联征：内皮损伤、血流淤滞、高凝状态" },
  { term: "arrhythmia", zh: "心律失常", note: "激动起源或传导异常所致心脏节律紊乱" }
];

const CUSTOM_DICT_KEY = "or_custom_dict_v1";

export function loadCustomDict(): DictEntry[] {
  try {
    const raw = localStorage.getItem(CUSTOM_DICT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomDict(entries: DictEntry[]): void {
  try {
    localStorage.setItem(CUSTOM_DICT_KEY, JSON.stringify(entries.slice(0, 20000)));
  } catch {
    // Ignore storage quota
  }
}

export function parseCustomDictText(raw: string): DictEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((x) => x && x.term && x.zh)
        .map((x) => ({ term: String(x.term).trim(), zh: String(x.zh).trim(), note: x.note ? String(x.note) : undefined }));
    }
    return Object.entries(parsed).map(([term, zh]) => ({ term: term.trim(), zh: String(zh).trim() }));
  }
  // TSV / CSV fallback (term \t definition)
  return trimmed
    .split(/\r?\n/)
    .map((line) => {
      const parts = line.split(/\t|,/);
      if (parts.length < 2) return null;
      return { term: parts[0].trim(), zh: parts.slice(1).join(" ").trim() };
    })
    .filter((x): x is DictEntry => !!x && !!x.term && !!x.zh);
}

/**
 * 0ms offline lookup prioritizing user-mounted glossary then built-in medical terms.
 */
export function lookupOfflineDict(query: string): DictEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return BUILTIN_MEDICAL_DICT.slice(0, 6);
  const all = [...loadCustomDict(), ...BUILTIN_MEDICAL_DICT];
  return all
    .filter(
      (e) =>
        e.term.toLowerCase().includes(q) ||
        e.zh.toLowerCase().includes(q) ||
        (e.note ?? "").toLowerCase().includes(q)
    )
    .slice(0, 12);
}

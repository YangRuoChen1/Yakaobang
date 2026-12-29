import { LocaleId } from "../types/schema";

const dict = {
  zh: {
    backToYkb: "返回鸭考帮",
    openPdf: "打开本地 PDF",
    mountFolder: "挂载文件夹",
    library: "文档库",
    annotations: "批注与大纲",
    searchPlaceholder: "搜索文档 / 摘录 / 笔记 (Ctrl+K)...",
    smartDark: "智能夜间",
    pageOffset: "页码偏移",
    undo: "撤销",
    redo: "重做",
    jumpBack: "后退",
    jumpForward: "前进",
    exportMd: "导出 MD",
    exportJson: "导出 Sidecar",
    addHighlight: "高亮摘录",
    addNotePlaceholder: "写下你的理解或记忆口诀（自动双向回链当前页）...",
    emptyBlocks: "选中 PDF 正文即可生成高亮 Block，或点击下方新增当前页笔记。",
    newPageNote: "＋ 新增当前页笔记",
    cmdPaletteTitle: "命令面板",
    externalModified: "检测到外部文件已更新，点击重载并通过文本锚点重新贴合批注",
    reload: "重载文档",
    cacheUsage: "LRU 显存",
    themeLight: "纯白日间",
    themeSepia: "暖纸护眼",
    themeSoftDark: "深空灰",
    themeOled: "OLED 纯黑",
    sampleLoaded: "已加载 3 页交互示例 PDF",
    jumpToPage: "跳至"
  },
  en: {
    backToYkb: "Back to QBank",
    openPdf: "Open PDF",
    mountFolder: "Mount Folder",
    library: "Library",
    annotations: "Blocks & Outline",
    searchPlaceholder: "Search docs / highlights / notes (Ctrl+K)...",
    smartDark: "Smart Dark",
    pageOffset: "Page Offset",
    undo: "Undo",
    redo: "Redo",
    jumpBack: "Back",
    jumpForward: "Forward",
    exportMd: "Export MD",
    exportJson: "Export Sidecar",
    addHighlight: "Highlight",
    addNotePlaceholder: "Write a note linked bidirectionally to this page...",
    emptyBlocks: "Select text in the PDF to create a Block, or add a note for this page.",
    newPageNote: "+ Add Page Note",
    cmdPaletteTitle: "Command Palette",
    externalModified: "External file change detected. Reload to re-anchor highlights.",
    reload: "Reload",
    cacheUsage: "LRU RAM",
    themeLight: "Crisp Light",
    themeSepia: "Warm Sepia",
    themeSoftDark: "Soft Dark",
    themeOled: "OLED Dark",
    sampleLoaded: "3-page interactive sample PDF loaded",
    jumpToPage: "Go to"
  }
} as const;

export type I18nKey = keyof typeof dict.zh;

export function t(locale: LocaleId, key: I18nKey): string {
  return dict[locale][key];
}

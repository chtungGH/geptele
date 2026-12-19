// assets/js/printSheet.js
// A4 紙本純英文單字清單列印引擎（僅輸出純單字、詞性與檢核格，絕不輸出中文解釋與例句）

import { escapeHtml } from "./firebaseConfig.js?v=20261212a";

function formatTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}/${m}/${d}`;
}

export function buildWordListPrintHtml({
  title = "GEPT 單字檢核清單",
  subtitle = "",
  userId = "",
  items = [],
  sections = null
} = {}) {
  const sanitizeList = (list) => (Array.isArray(list) ? list : [])
    .map((it) => ({
      word: String(it?.word || it?.單字 || "").trim(),
      pos: String(it?.pos || it?.詞性 || "").trim(),
      statusText: String(it?.statusText || "").trim()
    }))
    .filter((it) => it.word);

  const renderGridRows = (list) => list.map((it, idx) => `
    <div class="word-cell">
      <div class="cell-left">
        <span class="idx">${idx + 1}.</span>
        <span class="word-text">${escapeHtml(it.word)}</span>
        ${it.pos ? `<span class="tag-pos">${escapeHtml(it.pos)}</span>` : ""}
      </div>
      <div class="cell-right">
        ${it.statusText ? `<span class="tag-status">${escapeHtml(it.statusText)}</span>` : ""}
        <span class="check-box" aria-hidden="true"></span>
      </div>
    </div>
  `).join("");

  const cleanSections = Array.isArray(sections)
    ? sections
        .map((sec) => ({
          heading: String(sec?.heading || "").trim(),
          items: sanitizeList(sec?.items)
        }))
        .filter((sec) => sec.items.length > 0)
    : [];

  const flatItems = sanitizeList(items);
  const totalCount = cleanSections.length > 0
    ? cleanSections.reduce((sum, s) => sum + s.items.length, 0)
    : flatItems.length;

  const bodyHtml = cleanSections.length > 0
    ? cleanSections.map((sec) => `
        <section class="sheet-section">
          <div class="section-heading">
            <span>${escapeHtml(sec.heading)}</span>
            <span class="sec-count">共 ${sec.items.length} 字</span>
          </div>
          <div class="word-grid">${renderGridRows(sec.items)}</div>
        </section>
      `).join("")
    : `<div class="word-grid">${renderGridRows(flatItems)}</div>`;

  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}｜智柏數位教育・GEPT 初級英檢學院</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 12mm 14mm 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 0;
      font-family: "Inter", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
      color: #1f2937; background: #fff;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .sheet-header {
      border-bottom: 2px solid #23374d;
      padding-bottom: 8px; margin-bottom: 12px;
      display: flex; justify-content: space-between; align-items: flex-end; gap: 12px;
    }
    .brand-tag {
      display: inline-block; font-size: 10px; font-weight: 800;
      color: #c8533b; border: 1.5px solid #c8533b; border-radius: 4px;
      padding: 1px 6px; margin-bottom: 4px;
    }
    h1 { margin: 0; font-size: 18px; font-weight: 900; color: #23374d; }
    .subtitle { margin: 3px 0 0; font-size: 11px; color: #57534e; }
    .meta-box { text-align: right; font-size: 11px; color: #44403c; line-height: 1.55; white-space: nowrap; }
    .sheet-section { margin-bottom: 14px; }
    .section-heading {
      display: flex; justify-content: space-between; align-items: center;
      font-size: 13px; font-weight: 900; color: #23374d;
      background: #f5f0e6; border-left: 4px solid #23374d;
      padding: 5px 10px; margin-bottom: 8px; border-radius: 4px;
    }
    .sec-count { font-size: 11px; color: #57534e; font-weight: 700; }
    .word-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; }
    .word-cell {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      border: 1px solid #d6d3d1; border-radius: 6px;
      padding: 6px 9px; page-break-inside: avoid; break-inside: avoid;
    }
    .cell-left { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
    .idx { font-size: 11px; font-weight: 700; color: #78716c; min-width: 22px; }
    .word-text { font-size: 14px; font-weight: 800; color: #1c1917; letter-spacing: 0.01em; }
    .tag-pos { font-size: 10px; color: #64748b; font-weight: 700; }
    .cell-right { display: flex; align-items: center; gap: 6px; shrink: 0; }
    .tag-status { font-size: 10px; font-weight: 700; color: #0f766e; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 4px; padding: 1px 5px; }
    .check-box { display: inline-block; width: 15px; height: 15px; border: 1.5px solid #44403c; border-radius: 3px; }
    .sheet-footer {
      margin-top: 14px; padding-top: 6px; border-top: 1px dashed #d6d3d1;
      display: flex; justify-content: space-between; font-size: 10px; color: #78716c;
    }
  </style>
</head>
<body>
  <header class="sheet-header">
    <div>
      <div class="brand-tag">智柏數位教育｜GEPT 初級英檢學院・純單字檢核表</div>
      <h1>${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="subtitle">${escapeHtml(subtitle)}</p>` : ""}
    </div>
    <div class="meta-box">
      ${userId ? `<div>學員序號：<strong>${escapeHtml(userId)}</strong></div>` : ""}
      <div>列印日期：${formatTodayStr()}</div>
      <div>總計單字：<strong>${totalCount}</strong> 字</div>
    </div>
  </header>
  ${bodyHtml}
  <footer class="sheet-footer">
    <span>※ 本清單僅含英文單字與詞性，供親子口試、拼字聽寫與紙本複習檢核使用。</span>
    <span>智柏數位教育｜GEPT 初級英檢學院</span>
  </footer>
</body>
</html>`;
}

export function printWordListA4(options = {}) {
  const html = buildWordListPrintHtml(options);
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    window.showToast?.("瀏覽器無法建立列印預覽", "warn");
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch {}
    setTimeout(() => iframe.remove(), 1200);
  }, 180);
}

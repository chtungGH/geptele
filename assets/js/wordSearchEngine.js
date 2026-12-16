// assets/js/wordSearchEngine.js?v=20261210l
// GEPT Oxford Club — Word Search（單字尋寶／字海找字）自動盤面生成、8 方向磁吸直線與 A4 紙本找字單列印引擎

import { escapeHtml } from "./firebaseConfig.js?v=20261212a";
import { getWordText, getWordZh, getWordPos } from "./wordMastery.js?v=20261212a";

export const WORDSEARCH_PRESETS = {
  easy: {
    key: "easy",
    size: 9,
    targetWords: 6,
    minLen: 3,
    maxLen: 7,
    hintLimit: 3,
    points: 15,
    label: "9×9 入門盤",
    dirDesc: "僅向右 →、向下 ↓",
    dirs: [
      [0, 1], // →
      [1, 0]  // ↓
    ]
  },
  medium: {
    key: "medium",
    size: 11,
    targetWords: 9,
    minLen: 3,
    maxLen: 9,
    hintLimit: 4,
    points: 25,
    label: "11×11 標準盤",
    dirDesc: "橫、直與斜線（→ ↓ ↘ ↗）",
    dirs: [
      [0, 1],  // →
      [1, 0],  // ↓
      [1, 1],  // ↘
      [-1, 1]  // ↗
    ]
  },
  hard: {
    key: "hard",
    size: 13,
    targetWords: 12,
    minLen: 4,
    maxLen: 11,
    hintLimit: 5,
    points: 40,
    label: "13×13 大師盤",
    dirDesc: "全 8 方向（含反向倒拼）",
    dirs: [
      [0, 1],   // →
      [0, -1],  // ←
      [1, 0],   // ↓
      [-1, 0],  // ↑
      [1, 1],   // ↘
      [-1, -1], // ↖
      [-1, 1],  // ↗
      [1, -1]   // ↙
    ]
  }
};

// 英倫牛津柔和螢光筆色盤（半透明膠囊線，交叉時字母依然清晰透亮）
export const HIGHLIGHT_COLORS = [
  "#2E6F5E", // 翡翠綠
  "#2B4C7E", // 牛津藍
  "#D49B35", // 蜂蜜金
  "#C6362F", // 皇家紅
  "#6D4C9E", // 典雅紫
  "#0E7490", // 湖水青
  "#B45309", // 琥珀橘
  "#BE185D"  // 莓果紅
];

const FILL_LETTERS = "EEEEEEEEEEEEAAAAAAAAARRRRRRRRTTTTTTTSSSSSSNNNNNNIIIIIIOOOOOOLLLLLLDDDDCCCPPPPMMMHHGGGBBWWYYFFVVKK";

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function filterWordSearchEligible(wordBank = [], { minLen = 3, maxLen = 10 } = {}) {
  const seen = new Set();
  const out = [];
  for (const item of wordBank || []) {
    const raw = getWordText(item).trim();
    if (!/^[a-zA-Z]+$/.test(raw)) continue;
    const upper = raw.toUpperCase();
    if (upper.length < minLen || upper.length > maxLen) continue;
    if (seen.has(upper)) continue;
    seen.add(upper);
    out.push({
      item,
      word: raw,
      upper,
      zh: getWordZh(item),
      pos: getWordPos(item)
    });
  }
  return out;
}

function canPlaceStraight(grid, size, letters, r, c, dr, dc) {
  const len = letters.length;
  const endR = r + dr * (len - 1);
  const endC = c + dc * (len - 1);
  if (endR < 0 || endR >= size || endC < 0 || endC >= size) return null;

  let overlaps = 0;
  for (let i = 0; i < len; i++) {
    const rr = r + dr * i;
    const cc = c + dc * i;
    const cur = grid[rr][cc];
    if (cur !== null) {
      if (cur !== letters[i]) return null;
      overlaps++;
    }
  }
  // 不可整條完全重疊在別人的單字上（避免子字完全被吞掉）
  if (overlaps === len) return null;
  return { overlaps };
}

/**
 * 產生一張 Word Search 盤面
 */
export function generateWordSearchPuzzle(wordBank = [], presetKey = "easy", { priorityWords = null } = {}) {
  const preset = WORDSEARCH_PRESETS[presetKey] || WORDSEARCH_PRESETS.easy;
  const size = preset.size;

  const eligibleAll = filterWordSearchEligible(wordBank, {
    minLen: preset.minLen,
    maxLen: Math.min(preset.maxLen, size)
  });
  if (eligibleAll.length < 3) return null;

  // 若有自訂題庫，優先從自訂題庫抽詞，不足再以全系統題庫補足
  let pool = [];
  if (Array.isArray(priorityWords) && priorityWords.length > 0) {
    const priEligible = filterWordSearchEligible(priorityWords, {
      minLen: preset.minLen,
      maxLen: Math.min(preset.maxLen, size)
    });
    const priSet = new Set(priEligible.map((w) => w.upper));
    pool = [...shuffle(priEligible), ...shuffle(eligibleAll.filter((w) => !priSet.has(w.upper)))];
  } else {
    pool = shuffle(eligibleAll);
  }

  // 避免挑選彼此為子字串的單字（例如同時選 CAT 和 CATCH 容易在直線中誤判）
  const picked = [];
  for (const cand of pool) {
    if (picked.length >= preset.targetWords * 2) break;
    const conflict = picked.some((p) => p.upper.includes(cand.upper) || cand.upper.includes(p.upper));
    if (!conflict) picked.push(cand);
  }
  // 長字先放比較容易成功，同時打散同長度順序
  picked.sort((a, b) => (b.upper.length - a.upper.length) || (Math.random() - 0.5));

  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  const placed = [];

  for (const entry of picked) {
    if (placed.length >= preset.targetWords) break;
    const letters = [...entry.upper];
    let bestMove = null;
    let bestScore = -1;

    // 嘗試 50 個隨機起點與合法方向，優先選擇有自然交叉的擺法
    const dirs = shuffle(preset.dirs);
    for (let t = 0; t < 60; t++) {
      const [dr, dc] = dirs[t % dirs.length];
      const r = Math.floor(Math.random() * size);
      const c = Math.floor(Math.random() * size);
      const res = canPlaceStraight(grid, size, letters, r, c, dr, dc);
      if (!res) continue;
      // 偏好有 1~2 個交叉點且斜線／橫直均衡
      const diagBonus = dr !== 0 && dc !== 0 ? 4 : 0;
      const moveScore = res.overlaps * 18 + diagBonus + Math.random() * 6;
      if (moveScore > bestScore) {
        bestScore = moveScore;
        bestMove = { r, c, dr, dc };
      }
    }

    if (bestMove) {
      const cells = [];
      for (let i = 0; i < letters.length; i++) {
        const rr = bestMove.r + bestMove.dr * i;
        const cc = bestMove.c + bestMove.dc * i;
        grid[rr][cc] = letters[i];
        cells.push({ r: rr, c: cc });
      }
      placed.push({
        id: placed.length,
        word: entry.word,
        upper: entry.upper,
        zh: entry.zh,
        pos: entry.pos,
        item: entry.item,
        start: cells[0],
        end: cells[cells.length - 1],
        cells,
        color: HIGHLIGHT_COLORS[placed.length % HIGHLIGHT_COLORS.length],
        found: false,
        revealed: false
      });
    }
  }

  if (placed.length < 2) return null;

  // 以盤面已出現字母混合高頻英文字母填滿空白格，視覺自然不易破綻
  const placedLetters = placed.map((p) => p.upper).join("");
  const mixPool = placedLetters + FILL_LETTERS;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === null) {
        grid[r][c] = mixPool[Math.floor(Math.random() * mixPool.length)];
      }
    }
  }

  // 右側清單依字母排序方便查閱
  placed.sort((a, b) => a.upper.localeCompare(b.upper));
  placed.forEach((p, idx) => {
    p.id = idx;
    p.color = HIGHLIGHT_COLORS[idx % HIGHLIGHT_COLORS.length];
  });

  return {
    preset,
    size,
    grid,
    placed
  };
}

/**
 * 磁吸直線演算法：給定起點 (sr, sc) 與游標目前格 (er, ec)，自動磁吸至最接近的 8 方向直線（橫、直、45°斜線）
 * 回傳該直線上的所有格子陣列 [{r, c}, ...]
 */
export function snapLineBetween(startCell, endCell, size) {
  if (!startCell || !endCell) return [];
  const drRaw = endCell.r - startCell.r;
  const dcRaw = endCell.c - startCell.c;
  if (drRaw === 0 && dcRaw === 0) return [{ r: startCell.r, c: startCell.c }];

  const angle = Math.atan2(drRaw, dcRaw); // -PI ~ PI
  const octant = Math.round(angle / (Math.PI / 4)); // -4 ~ 4
  const normOct = ((octant % 8) + 8) % 8;
  const dirTable = [
    [0, 1],   // 0: →
    [1, 1],   // 1: ↘
    [1, 0],   // 2: ↓
    [1, -1],  // 3: ↙
    [0, -1],  // 4: ←
    [-1, -1], // 5: ↖
    [-1, 0],  // 6: ↑
    [-1, 1]   // 7: ↗
  ];
  const [dr, dc] = dirTable[normOct];

  // 計算步數（水平／垂直取軸距，斜線取平均投影步數）
  const rawSteps = (dr !== 0 && dc !== 0)
    ? Math.round((Math.abs(drRaw) + Math.abs(dcRaw)) / 2)
    : Math.max(Math.abs(drRaw), Math.abs(dcRaw));

  const cells = [];
  for (let i = 0; i <= rawSteps; i++) {
    const rr = startCell.r + dr * i;
    const cc = startCell.c + dc * i;
    if (rr < 0 || rr >= size || cc < 0 || cc >= size) break;
    cells.push({ r: rr, c: cc });
  }
  return cells;
}

/**
 * 隱藏 iframe 一鍵列印 A4 紙本 Word Search 學習單（絕不印出答案線，讓老師家長直接發給孩子用紙筆畫！）
 */
export function printWordSearchA4(puzzle, {
  clueMode = "en",
  libraryName = "全系統題庫",
  userId = ""
} = {}) {
  if (!puzzle) return false;
  const today = new Date().toISOString().slice(0, 10);
  const cellPx = puzzle.size <= 9 ? 46 : puzzle.size <= 11 ? 39 : 34;
  const fontPx = puzzle.size <= 9 ? 22 : puzzle.size <= 11 ? 18 : 15;

  const html = `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8" />
<title>GEPT Word Search 找字學習單</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif; color: #1e293b; margin: 0; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #1b365d; padding-bottom: 8px; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 20px; color: #1b365d; }
  .meta { font-size: 11px; color: #475569; margin-top: 4px; }
  .board-wrap { display: flex; justify-content: center; margin: 16px 0 22px 0; }
  table.ws-grid { border-collapse: collapse; border: 2.5px solid #1b365d; }
  table.ws-grid td {
    width: ${cellPx}px; height: ${cellPx}px;
    border: 1px solid #cbd5e1;
    text-align: center; vertical-align: middle;
    font-family: "Georgia", "Times New Roman", serif;
    font-weight: 900; font-size: ${fontPx}px; color: #1b365d;
  }
  h2 { font-size: 14px; color: #1b365d; border-left: 4px solid #c6362f; padding-left: 8px; margin: 0 0 10px 0; }
  .word-list { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; }
  .word-item { font-size: 13px; font-weight: 700; display: flex; align-items: center; gap: 6px; padding: 4px 0; border-bottom: 1px dashed #cbd5e1; }
  .box { width: 13px; height: 13px; border: 1.5px solid #334155; display: inline-block; flex-shrink: 0; border-radius: 2px; }
  .sub { font-size: 11px; color: #64748b; font-weight: 500; }
  .footer { margin-top: 24px; font-size: 10px; color: #64748b; text-align: right; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>GEPT Word Search 單字尋寶學習單</h1>
      <div class="meta">題庫：${escapeHtml(libraryName)} ｜ 盤面：${escapeHtml(puzzle.preset.label)}（${escapeHtml(puzzle.preset.dirDesc)}）｜ 模式：${clueMode === "zh" ? "看中文找英文" : "經典英文找字"}</div>
    </div>
    <div class="meta">姓名：____________ ｜ 日期：${today}</div>
  </div>

  <div class="board-wrap">
    <table class="ws-grid">
      ${puzzle.grid.map((row) => `
        <tr>${row.map((ch) => `<td>${escapeHtml(ch)}</td>`).join("")}</tr>
      `).join("")}
    </table>
  </div>

  <h2>本張尋寶單字清單（共 ${puzzle.placed.length} 字，找到請打勾）</h2>
  <div class="word-list">
    ${puzzle.placed.map((p) => `
      <div class="word-item">
        <span class="box"></span>
        ${clueMode === "zh"
          ? `<span>${escapeHtml(p.zh || p.word)} <span class="sub">(${p.upper.length} 字母)</span></span>`
          : `<span>${escapeHtml(p.word)}</span>`}
      </div>
    `).join("")}
  </div>

  <div class="footer">GEPT Oxford Club 玩轉英檢學院${userId ? ` · 學員 ${escapeHtml(userId)}` : ""}</div>
</body>
</html>`;

  document.getElementById("gept-ws-print-iframe")?.remove();
  const iframe = document.createElement("iframe");
  iframe.id = "gept-ws-print-iframe";
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) return false;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {}
  }, 260);
  return true;
}

// ============================================================================
// 純前端零依賴 A4 高解析度 Word Search PDF 產生器（100% 繁中清晰、手機電腦皆可一鍵下載）
// ============================================================================

function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function asciiToUint8Array(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
  return bytes;
}

/**
 * 將多張同尺寸 JPEG 頁面封裝成標準 A4 PDF 1.4 檔案（595.28 x 841.89 pt）
 * 零外部套件依賴、嚴格計算 xref byte offsets，所有 PDF 檢視器／LINE／ibon 皆可開啟列印
 */
function buildA4PdfFromJpegs(pages) {
  const pageW = 595.28;
  const pageH = 841.89;
  const totalPages = pages.length;

  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // For each page i (0..N-1):
  //   pageObjId    = 3 + i * 3
  //   imgObjId     = 4 + i * 3
  //   contentObjId = 5 + i * 3
  const chunks = [];
  let offset = 0;
  const pushBytes = (u8) => {
    chunks.push(u8);
    offset += u8.length;
  };
  const pushStr = (s) => pushBytes(asciiToUint8Array(s));

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  const objOffsets = [0]; // 1-based indexing (index 0 unused)
  const beginObj = (id) => {
    objOffsets[id] = offset;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => pushStr("endobj\n");

  const kidsRefs = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");

  // 1: Catalog
  beginObj(1);
  pushStr("<< /Type /Catalog /Pages 2 0 R >>\n");
  endObj();

  // 2: Pages
  beginObj(2);
  pushStr(`<< /Type /Pages /Kids [${kidsRefs}] /Count ${totalPages} >>\n`);
  endObj();

  pages.forEach((pg, i) => {
    const pageObjId = 3 + i * 3;
    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const imgName = `/Im${i + 1}`;

    // Page object
    beginObj(pageObjId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      `/Resources << /XObject << ${imgName} ${imgObjId} 0 R >> >> ` +
      `/Contents ${contentObjId} 0 R >>\n`
    );
    endObj();

    // Image XObject (DCTDecode JPEG)
    beginObj(imgObjId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`
    );
    pushBytes(pg.bytes);
    pushStr("\nendstream\n");
    endObj();

    // Content stream drawing image full-bleed on A4
    const streamStr = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n${imgName} Do\nQ\n`;
    const streamBytes = asciiToUint8Array(streamStr);
    beginObj(contentObjId);
    pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr("endstream\n");
    endObj();
  });

  const xrefOffset = offset;
  const objCount = 2 + totalPages * 3 + 1;
  pushStr(`xref\n0 ${objCount}\n`);
  pushStr("0000000000 65535 f \n");
  for (let id = 1; id < objCount; id++) {
    const offStr = String(objOffsets[id] || 0).padStart(10, "0");
    pushStr(`${offStr} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${objCount} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  );

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return new Blob([out], { type: "application/pdf" });
}

function drawTruncatedText(ctx, text, x, y, maxW) {
  const raw = String(text || "");
  if (ctx.measureText(raw).width <= maxW) {
    ctx.fillText(raw, x, y);
    return;
  }
  let s = raw;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) {
    s = s.slice(0, -1);
  }
  ctx.fillText(`${s}…`, x, y);
}

/**
 * 繪製單頁高解析度 A4 Word Search Canvas（1654 x 2339 px ≈ 200 DPI）
 */
function renderWordSearchA4Canvas(puzzle, {
  clueMode = "en",
  libraryName = "全系統題庫",
  userId = "",
  isAnswerPage = false,
  pageNum = 1,
  totalPages = 1
} = {}) {
  const W = 1654;
  const H = 2339;
  const M = 104; // 安全印刷邊界
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  const SANS = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif';
  const SERIF = 'Georgia, "Times New Roman", "Noto Serif TC", serif';
  const today = new Date().toISOString().slice(0, 10);

  // 純白紙底
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);

  // 頂部牛津學院裝飾雙細線
  ctx.fillStyle = isAnswerPage ? "#C6362F" : "#1B365D";
  ctx.fillRect(M, 66, W - M * 2, 8);
  ctx.fillStyle = "#D49B35";
  ctx.fillRect(M, 78, W - M * 2, 3);

  // 標題區（左：主標，右：姓名與日期欄，絕不與下方副標重疊）
  ctx.fillStyle = isAnswerPage ? "#A02822" : "#1B365D";
  ctx.font = `900 44px ${SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(
    isAnswerPage ? "GEPT Word Search 家長解答卷（Answer Key）" : "GEPT Word Search 單字尋寶學習單",
    M,
    104
  );

  // 右上姓名與日期欄（與主標同列對齊）
  ctx.textAlign = "right";
  ctx.fillStyle = "#334155";
  ctx.font = `700 24px ${SANS}`;
  if (isAnswerPage) {
    ctx.fillText(`解答核對用 ｜ 日期：${today}`, W - M, 120);
  } else {
    ctx.fillText(`姓名：____________  日期：${today}`, W - M, 120);
  }

  // 副標資訊（獨享整行全寬，絕不截斷重疊）
  ctx.textAlign = "left";
  ctx.fillStyle = "#475569";
  ctx.font = `600 23px ${SANS}`;
  const modeStr = clueMode === "zh" ? "看中文找英文" : "經典英文找字";
  const metaLine = `題庫：${libraryName} ｜ 盤面：${puzzle.preset.label}（${puzzle.preset.dirDesc}）｜ 模式：${modeStr}`;
  drawTruncatedText(ctx, metaLine, M, 168, W - M * 2);

  // 分隔線
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, 214);
  ctx.lineTo(W - M, 214);
  ctx.stroke();

  // ==================== 置中字母盤面 ====================
  const size = puzzle.size;
  const maxBoardPx = 1140;
  const cellPx = Math.floor(maxBoardPx / size);
  const boardPx = cellPx * size;
  const boardX = Math.round((W - boardPx) / 2);
  const boardY = 256;

  // 柔和紙框底色
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(boardX, boardY, boardPx, boardPx);

  // 若為家長解答卷，先畫半透明彩色螢光筆答案線（跟網頁視覺一致）
  if (isAnswerPage) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = Math.round(cellPx * 0.68);
    puzzle.placed.forEach((w) => {
      const start = w.start || w.cells?.[0];
      const end = w.end || w.cells?.[w.cells.length - 1];
      if (!start || !end) return;
      const x1 = boardX + (start.c + 0.5) * cellPx;
      const y1 = boardY + (start.r + 0.5) * cellPx;
      const x2 = boardX + (end.c + 0.5) * cellPx;
      const y2 = boardY + (end.r + 0.5) * cellPx;
      ctx.strokeStyle = w.color || "#2E6F5E";
      ctx.globalAlpha = 0.34;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    });
    ctx.restore();
  }

  // 繪製內格細線
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 2;
  for (let i = 1; i < size; i++) {
    ctx.beginPath();
    ctx.moveTo(boardX + i * cellPx, boardY);
    ctx.lineTo(boardX + i * cellPx, boardY + boardPx);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(boardX, boardY + i * cellPx);
    ctx.lineTo(boardX + boardPx, boardY + i * cellPx);
    ctx.stroke();
  }

  // 繪製粗外框
  ctx.strokeStyle = "#1B365D";
  ctx.lineWidth = 6;
  ctx.strokeRect(boardX, boardY, boardPx, boardPx);

  // 繪製每一格英文字母
  const letterFontPx = size <= 9 ? 54 : size <= 11 ? 46 : 38;
  ctx.fillStyle = "#1B365D";
  ctx.font = `900 ${letterFontPx}px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const ch = String(puzzle.grid[r][c] || "");
      ctx.fillText(ch, boardX + (c + 0.5) * cellPx, boardY + (r + 0.5) * cellPx + 2);
    }
  }

  // ==================== 下方單字清單區 ====================
  const listTopY = boardY + boardPx + 62;
  ctx.fillStyle = isAnswerPage ? "#C6362F" : "#2E6F5E";
  ctx.fillRect(M, listTopY, 10, 38);

  ctx.fillStyle = "#1B365D";
  ctx.font = `900 32px ${SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(
    isAnswerPage
      ? `解答對照表（共 ${puzzle.placed.length} 字・含中英釋義）`
      : `本張尋寶單字清單（共 ${puzzle.placed.length} 字，找到請在方框打勾）`,
    M + 24,
    listTopY + 2
  );

  const cols = isAnswerPage ? 2 : 3;
  const colGap = 36;
  const colW = Math.floor((W - M * 2 - colGap * (cols - 1)) / cols);
  const rowH = isAnswerPage ? 68 : 66;
  const itemsStartY = listTopY + 62;

  puzzle.placed.forEach((p, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = M + col * (colW + colGap);
    const y = itemsStartY + row * rowH;
    if (y + rowH > H - 110) return;

    if (isAnswerPage) {
      // 解答卷：色點 ＋ 英文單字 ＋ 詞性中文
      ctx.fillStyle = p.color || "#2E6F5E";
      ctx.beginPath();
      ctx.arc(x + 12, y + 24, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#1B365D";
      ctx.font = `900 28px ${SERIF}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const enText = String(p.word || p.upper || "");
      ctx.fillText(enText, x + 34, y + 24);
      const enW = ctx.measureText(enText).width;

      ctx.fillStyle = "#475569";
      ctx.font = `600 22px ${SANS}`;
      const zhFull = `${p.pos ? `${p.pos} ` : ""}${p.zh || ""}`.trim();
      drawTruncatedText(ctx, zhFull, x + 48 + enW, y + 25, Math.max(80, colW - 56 - enW));
    } else {
      // 題目卷：勾選框 ＋ 目標題目
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y + 10, 26, 26);

      ctx.fillStyle = "#1E293B";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      if (clueMode === "zh") {
        ctx.font = `700 24px ${SANS}`;
        const label = `${p.zh || p.word} (${p.upper.length}字)`;
        drawTruncatedText(ctx, label, x + 40, y + 24, colW - 44);
      } else {
        ctx.font = `800 28px ${SERIF}`;
        drawTruncatedText(ctx, p.word || p.upper, x + 40, y + 24, colW - 44);
      }
    }

    // 底部虛線分隔
    ctx.save();
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(x, y + rowH - 12);
    ctx.lineTo(x + colW, y + rowH - 12);
    ctx.stroke();
    ctx.restore();
  });

  // ==================== 頁尾 ====================
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, H - 96);
  ctx.lineTo(W - M, H - 96);
  ctx.stroke();

  ctx.fillStyle = "#64748B";
  ctx.font = `600 20px ${SANS}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`GEPT Oxford Club 玩轉英檢學院${userId ? ` · 學員 ${userId}` : ""}`, M, H - 76);

  ctx.textAlign = "right";
  ctx.fillText(`第 ${pageNum} / ${totalPages} 頁`, W - M, H - 76);

  return canvas;
}

/**
 * 一鍵輸出並下載標準 A4 PDF 檔案（手機／平板／電腦皆可直接存檔、傳 LINE 或超商列印）
 * @returns {{ ok: boolean, filename: string, pageCount: number, byteSize: number }}
 */
export function exportWordSearchPdf(puzzle, {
  clueMode = "en",
  libraryName = "全系統題庫",
  userId = "",
  includeAnswerKey = false
} = {}) {
  if (!puzzle || !Array.isArray(puzzle.grid) || !Array.isArray(puzzle.placed)) {
    return { ok: false, filename: "", pageCount: 0, byteSize: 0 };
  }

  const totalPages = includeAnswerKey ? 2 : 1;
  const pageCanvases = [
    renderWordSearchA4Canvas(puzzle, {
      clueMode,
      libraryName,
      userId,
      isAnswerPage: false,
      pageNum: 1,
      totalPages
    })
  ];

  if (includeAnswerKey) {
    pageCanvases.push(
      renderWordSearchA4Canvas(puzzle, {
        clueMode,
        libraryName,
        userId,
        isAnswerPage: true,
        pageNum: 2,
        totalPages
      })
    );
  }

  const jpegPages = pageCanvases.map((cv) => {
    const dataUrl = cv.toDataURL("image/jpeg", 0.92);
    const b64 = dataUrl.split(",")[1] || "";
    return {
      width: cv.width,
      height: cv.height,
      bytes: base64ToUint8Array(b64)
    };
  });

  const pdfBlob = buildA4PdfFromJpegs(jpegPages);
  const today = new Date().toISOString().slice(0, 10);
  const suffix = includeAnswerKey ? "_含解答" : "";
  const filename = `GEPT_WordSearch_${puzzle.size}x${puzzle.size}_${today}${suffix}.pdf`;

  const url = URL.createObjectURL(pdfBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    try { URL.revokeObjectURL(url); } catch {}
  }, 4000);

  return {
    ok: true,
    filename,
    pageCount: totalPages,
    byteSize: pdfBlob.size
  };
}

/**
 * 彈出清爽的「輸出 PDF / 列印學習單」選擇視窗（單人與共學字海尋寶共用）
 */
export function openWordSearchPdfModal(puzzle, {
  clueMode = "en",
  libraryName = "全系統題庫",
  userId = ""
} = {}) {
  if (!puzzle) return;
  document.getElementById("gept-ws-pdf-modal")?.remove();

  const modal = document.createElement("div");
  modal.id = "gept-ws-pdf-modal";
  modal.className = "fixed inset-0 z-[130] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in";
  modal.innerHTML = `
    <div class="w-full max-w-md rounded-3xl bg-white border-2 border-[#CFD9E7] shadow-2xl overflow-hidden" onclick="event.stopPropagation()">
      <div class="px-5 py-4 bg-gradient-to-r from-indigoInk to-indigoLight text-white flex items-center justify-between">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-file-pdf text-amber-300 text-lg"></i>
          <div>
            <h3 class="font-serif font-black text-base leading-tight">輸出 A4 紙本找字學習單</h3>
            <p class="text-[11px] text-slate-200 mt-0.5">${escapeHtml(puzzle.preset?.label || `${puzzle.size}×${puzzle.size}`)} · 共 ${puzzle.placed.length} 字 · ${clueMode === "zh" ? "看中文找英文" : "看英文找字"}</p>
          </div>
        </div>
        <button type="button" id="wspdf-close" class="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="p-5 space-y-3">
        <p class="text-xs text-mutedText leading-relaxed">
          下載標準 A4 <strong>.pdf</strong> 檔案，手機可直接傳到 LINE 或 7-11 ibon 列印，讓孩子用紙筆畫線玩字海尋寶！
        </p>

        <button type="button" id="wspdf-dl-with-ans" class="w-full p-3.5 rounded-2xl bg-jade hover:bg-emerald-700 text-white text-left flex items-center justify-between gap-3 shadow-sm cursor-pointer btn-storybook">
          <div class="flex items-center gap-3">
            <span class="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-lg shrink-0"><i class="fa-solid fa-file-pdf"></i></span>
            <div>
              <div class="text-sm font-black flex items-center gap-1.5">
                <span>輸出 PDF（題目卷 ＋ 家長解答卷）</span>
                <span class="px-1.5 py-0.5 rounded bg-amber-300 text-indigoInk text-[10px] font-black">推薦</span>
              </div>
              <div class="text-[11px] text-emerald-100 mt-0.5">共 2 頁 A4：第 1 頁給孩子寫，第 2 頁附彩色答案線與中文</div>
            </div>
          </div>
          <i class="fa-solid fa-download text-sm shrink-0"></i>
        </button>

        <button type="button" id="wspdf-dl-quiz-only" class="w-full p-3.5 rounded-2xl bg-paper hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-left flex items-center justify-between gap-3 cursor-pointer">
          <div class="flex items-center gap-3">
            <span class="w-10 h-10 rounded-xl bg-white border border-[#CFD9E7] text-cinnabar flex items-center justify-center text-lg shrink-0"><i class="fa-regular fa-file-pdf"></i></span>
            <div>
              <div class="text-sm font-black">輸出 PDF（僅純題目卷）</div>
              <div class="text-[11px] text-mutedText mt-0.5">共 1 頁 A4：乾淨空白盤面＋姓名日期欄＋勾選清單</div>
            </div>
          </div>
          <i class="fa-solid fa-download text-sm text-mutedText shrink-0"></i>
        </button>

        <button type="button" id="wspdf-direct-print" class="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-black text-mutedText hover:text-indigoInk flex items-center justify-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-print"></i>
          <span>電腦直接呼叫印表機列印</span>
        </button>
      </div>
    </div>
  `;

  const close = () => modal.remove();
  modal.onclick = close;
  modal.querySelector("#wspdf-close").onclick = close;

  modal.querySelector("#wspdf-dl-with-ans").onclick = () => {
    window.SoundFX?.playTap?.();
    const res = exportWordSearchPdf(puzzle, { clueMode, libraryName, userId, includeAnswerKey: true });
    if (res.ok) {
      window.showToast?.(`📄 已下載「${res.filename}」（2 頁含家長解答卷）！`, "success");
      close();
    }
  };

  modal.querySelector("#wspdf-dl-quiz-only").onclick = () => {
    window.SoundFX?.playTap?.();
    const res = exportWordSearchPdf(puzzle, { clueMode, libraryName, userId, includeAnswerKey: false });
    if (res.ok) {
      window.showToast?.(`📄 已下載「${res.filename}」（1 頁純題目卷）！`, "success");
      close();
    }
  };

  modal.querySelector("#wspdf-direct-print").onclick = () => {
    window.SoundFX?.playTap?.();
    close();
    printWordSearchA4(puzzle, { clueMode, libraryName, userId });
  };

  document.body.appendChild(modal);
}

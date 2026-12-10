// assets/js/wordSearchEngine.js?v=20261210l
// GEPT Oxford Club — Word Search（單字尋寶／字海找字）自動盤面生成、8 方向磁吸直線與 A4 紙本找字單列印引擎

import { escapeHtml } from "./firebaseConfig.js?v=20261210d";
import { getWordText, getWordZh, getWordPos } from "./wordMastery.js?v=20261210d";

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

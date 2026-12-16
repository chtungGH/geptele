// assets/js/crosswordEngine.js?v=20261210d
// GEPT Oxford Club — 英文單字縱橫填字遊戲 (Crossword) 自動盤面生成引擎
// 支援 3 段盤面預設（9×9 入門／11×11 標準／13×13 大師），嚴格檢查交叉與不誤連規則

import { getWordText, getWordZh, getWordPos } from "./wordMastery.js?v=20261212a";

export const CROSSWORD_PRESETS = {
  easy: {
    key: "easy",
    size: 9,
    minWords: 7,
    targetWords: 11,
    minLen: 3,
    maxLen: 8,
    givenRatio: 0.3,
    hintLimit: 3,
    points: 15,
    label: "9×9 入門盤"
  },
  medium: {
    key: "medium",
    size: 11,
    minWords: 10,
    targetWords: 16,
    minLen: 3,
    maxLen: 10,
    givenRatio: 0.22,
    hintLimit: 4,
    points: 25,
    label: "11×11 標準盤"
  },
  hard: {
    key: "hard",
    size: 13,
    minWords: 14,
    targetWords: 22,
    minLen: 3,
    maxLen: 12,
    givenRatio: 0.16,
    hintLimit: 5,
    points: 40,
    label: "13×13 大師盤"
  }
};

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * 過濾適合做英文 Crossword 的單字（純英文字母、無空白與標點）
 */
export function filterCrosswordEligibleWords(wordBank = [], { minLen = 3, maxLen = 9 } = {}) {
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

function canPlaceWord(grid, size, letters, r, c, dir) {
  const len = letters.length;
  if (dir === "H") {
    if (r < 0 || r >= size || c < 0 || c + len > size) return null;
    if (c > 0 && grid[r][c - 1] !== null) return null;
    if (c + len < size && grid[r][c + len] !== null) return null;
  } else {
    if (c < 0 || c >= size || r < 0 || r + len > size) return null;
    if (r > 0 && grid[r - 1][c] !== null) return null;
    if (r + len < size && grid[r + len][c] !== null) return null;
  }

  let intersections = 0;
  for (let i = 0; i < len; i++) {
    const rr = dir === "H" ? r : r + i;
    const cc = dir === "H" ? c + i : c;
    const existing = grid[rr][cc];

    if (existing !== null) {
      if (existing.ch !== letters[i]) return null;
      // 同方向不可重疊
      if (dir === "H" && existing.hasH) return null;
      if (dir === "V" && existing.hasV) return null;
      intersections++;
    } else {
      // 不可與平行相鄰字母誤貼
      if (dir === "H") {
        if (rr > 0 && grid[rr - 1][cc] !== null) return null;
        if (rr + 1 < size && grid[rr + 1][cc] !== null) return null;
      } else {
        if (cc > 0 && grid[rr][cc - 1] !== null) return null;
        if (cc + 1 < size && grid[rr][cc + 1] !== null) return null;
      }
    }
  }
  return { intersections };
}

function attemptGenerate(pool, preset) {
  const size = preset.size;
  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  const placed = [];
  const usedWords = new Set();

  const candidates = shuffle(pool);
  if (candidates.length === 0) return null;

  // 第一個字置中橫放（優先選 4~8 字母）
  const firstCand = candidates.find((w) => w.upper.length >= 4 && w.upper.length <= Math.min(8, size - 2)) || candidates[0];
  const r0 = Math.floor(size / 2);
  const c0 = Math.max(0, Math.floor((size - firstCand.upper.length) / 2));

  const placeOnGrid = (entry, r, c, dir) => {
    const idx = placed.length;
    for (let i = 0; i < entry.upper.length; i++) {
      const rr = dir === "H" ? r : r + i;
      const cc = dir === "H" ? c + i : c;
      if (!grid[rr][cc]) {
        grid[rr][cc] = { ch: entry.upper[i], hasH: false, hasV: false, acrossId: null, downId: null };
      }
      if (dir === "H") {
        grid[rr][cc].hasH = true;
        grid[rr][cc].acrossId = idx;
      } else {
        grid[rr][cc].hasV = true;
        grid[rr][cc].downId = idx;
      }
    }
    placed.push({
      id: idx,
      r,
      c,
      dir,
      upper: entry.upper,
      word: entry.word,
      zh: entry.zh,
      pos: entry.pos,
      item: entry.item,
      solved: false,
      clueNum: 0
    });
    usedWords.add(entry.upper);
  };

  placeOnGrid(firstCand, r0, c0, "H");

  // 逐字尋找最佳交叉位置
  let totalIntersections = 0;
  for (let pass = 0; pass < 3 && placed.length < preset.targetWords; pass++) {
    for (const cand of candidates) {
      if (placed.length >= preset.targetWords) break;
      if (usedWords.has(cand.upper)) continue;

      const letters = [...cand.upper];
      let bestMove = null;
      let bestScore = -1;

      // 掃描盤面上所有已放置格子尋找相同字母交叉點
      for (let rr = 0; rr < size; rr++) {
        for (let cc = 0; cc < size; cc++) {
          const cell = grid[rr][cc];
          if (!cell) continue;
          for (let k = 0; k < letters.length; k++) {
            if (letters[k] !== cell.ch) continue;
            const tryDirs = [];
            if (!cell.hasV) tryDirs.push("V");
            if (!cell.hasH) tryDirs.push("H");
            for (const dir of tryDirs) {
              const sr = dir === "V" ? rr - k : rr;
              const sc = dir === "H" ? cc - k : cc;
              const res = canPlaceWord(grid, size, letters, sr, sc, dir);
              if (res && res.intersections >= 1) {
                const centerDist = Math.abs(sr - size / 2) + Math.abs(sc - size / 2);
                const moveScore = res.intersections * 30 - centerDist * 0.5 + Math.random() * 4;
                if (moveScore > bestScore) {
                  bestScore = moveScore;
                  bestMove = { r: sr, c: sc, dir, intersections: res.intersections };
                }
              }
            }
          }
        }
      }

      if (bestMove) {
        placeOnGrid(cand, bestMove.r, bestMove.c, bestMove.dir);
        totalIntersections += bestMove.intersections;
      }
    }
  }

  return { size, grid, placed, totalIntersections };
}

/**
 * 產生一盤英文縱橫填字遊戲
 */
export function generateCrosswordPuzzle(wordBank = [], presetKey = "easy") {
  const preset = CROSSWORD_PRESETS[presetKey] || CROSSWORD_PRESETS.easy;
  const pool = filterCrosswordEligibleWords(wordBank, {
    minLen: preset.minLen,
    maxLen: Math.min(preset.maxLen, preset.size)
  });

  if (pool.length < 3) return null;

  let best = null;
  let bestRank = -1;
  const attempts = 40;
  for (let i = 0; i < attempts; i++) {
    const res = attemptGenerate(pool, preset);
    if (!res) continue;
    const rank = res.placed.length * 100 + res.totalIntersections * 18;
    if (rank > bestRank) {
      bestRank = rank;
      best = res;
    }
    if (res.placed.length >= preset.targetWords && res.totalIntersections >= preset.targetWords) {
      break;
    }
  }

  if (!best || best.placed.length < 2) return null;

  // 建立前端互動用格子結構與線索編號
  const size = best.size;
  const finalGrid = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      const raw = best.grid[r][c];
      if (!raw) return null;
      return {
        r,
        c,
        ch: raw.ch,
        acrossId: raw.acrossId,
        downId: raw.downId,
        clueNum: 0,
        isBlank: true,
        locked: false,
        revealed: false,
        userChar: "",
        tileId: null
      };
    })
  );

  // 依由上到下、由左到右編線索號碼
  let nextClueNum = 1;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = finalGrid[r][c];
      if (!cell) continue;
      const startsH = cell.acrossId !== null && best.placed[cell.acrossId].r === r && best.placed[cell.acrossId].c === c;
      const startsV = cell.downId !== null && best.placed[cell.downId].r === r && best.placed[cell.downId].c === c;
      if (startsH || startsV) {
        cell.clueNum = nextClueNum;
        if (startsH) best.placed[cell.acrossId].clueNum = nextClueNum;
        if (startsV) best.placed[cell.downId].clueNum = nextClueNum;
        nextClueNum++;
      }
    }
  }

  // 預留部分提示字母（每個單字至少留白一半以上，確保有挑戰感）
  const activeCells = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (finalGrid[r][c]) activeCells.push(finalGrid[r][c]);
    }
  }

  const targetGiven = Math.max(2, Math.round(activeCells.length * preset.givenRatio));
  const shuffledCells = shuffle(activeCells);
  let givenCount = 0;

  const countWordBlanks = (wId) => {
    if (wId === null) return 99;
    const w = best.placed[wId];
    let blanks = 0;
    for (let i = 0; i < w.upper.length; i++) {
      const rr = w.dir === "H" ? w.r : w.r + i;
      const cc = w.dir === "H" ? w.c + i : w.c;
      if (finalGrid[rr][cc]?.isBlank) blanks++;
    }
    return blanks;
  };

  for (const cell of shuffledCells) {
    if (givenCount >= targetGiven) break;
    const hBlanks = cell.acrossId !== null ? countWordBlanks(cell.acrossId) : 99;
    const vBlanks = cell.downId !== null ? countWordBlanks(cell.downId) : 99;
    const minKeepH = cell.acrossId !== null ? Math.max(2, Math.ceil(best.placed[cell.acrossId].upper.length * 0.55)) : 0;
    const minKeepV = cell.downId !== null ? Math.max(2, Math.ceil(best.placed[cell.downId].upper.length * 0.55)) : 0;

    if (hBlanks - 1 >= minKeepH && vBlanks - 1 >= minKeepV) {
      cell.isBlank = false;
      cell.locked = true;
      cell.userChar = cell.ch;
      givenCount++;
    }
  }

  // 蒐集所有剩餘空格字母做為可點擊字塊
  const tiles = [];
  let tileIdx = 0;
  for (const cell of activeCells) {
    if (cell.isBlank) {
      tiles.push({
        id: `t_${tileIdx++}_${cell.ch}`,
        ch: cell.ch,
        used: false
      });
    }
  }

  return {
    preset,
    size,
    grid: finalGrid,
    placed: best.placed,
    tiles: shuffle(tiles)
  };
}

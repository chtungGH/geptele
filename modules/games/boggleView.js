// modules/games/boggleView.js?v=20261210m
// GEPT Oxford Club — 經典 3×3 / 4×4 Boggle 尋字遊戲互動介面（22,623 字詞典＋圓環進度＋高密度緊湊單字標籤，一目了然、懸停看中文、點擊開詳解）

import {
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  formatRateLabel,
  renderRateSelectHtml,
  renderSpeakBtnHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  getLibraryMeta,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";
import {
  loadExternalDict,
  lookupExternalWordSync,
  makeExternalIdKey
} from "../../assets/js/externalDict.js?v=20261217a";
import {
  BOGGLE_SIZES,
  BOGGLE_TIME_MODES,
  buildBoggleDictionaryAsync,
  generateBoggleBoard,
  rotateBoggleBoardCW,
  findPathForPrefixOnBoard,
  calcBoggleWordScore,
  calcBoggleRewardPoints,
  areCellsAdjacent
} from "../../assets/js/boggleEngine.js?v=20261212a";

let cachedBankRef = null;
let cachedDict = null;

async function getOrBuildDict(wordBank) {
  if (cachedBankRef === wordBank && cachedDict) return cachedDict;
  cachedBankRef = wordBank;
  const [built] = await Promise.all([buildBoggleDictionaryAsync(wordBank), loadExternalDict()]);
  cachedDict = built;
  return cachedDict;
}

function formatSecClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export async function launchBoggleGame({
  stageEl,
  menuEl,
  fullBank,
  masteryConfig,
  getSelectedLibId,
  setSelectedLibId,
  renderLibSelectOptions,
  getSessionRate,
  setSessionRate,
  store,
  db,
  getActiveUserId,
  initialSize = 4,
  initialTimeMode = "120",
  registerCleanup
}) {
  menuEl.classList.add("hidden");
  stageEl.classList.remove("hidden");
  stageEl.innerHTML = `
    <div class="py-14 text-center text-xs sm:text-sm font-bold text-mutedText space-y-2">
      <div class="w-8 h-8 border-4 border-slate-200 border-t-indigoInk rounded-full animate-spin mx-auto"></div>
      <p>正在載入 22,000+ 標準英文詞典並生成黃金盤面...</p>
    </div>
  `;

  const dict = await getOrBuildDict(fullBank);

  let currentSize = Number(initialSize) === 3 ? 3 : 4;
  let currentTimeMode = BOGGLE_TIME_MODES.some((m) => m.key === String(initialTimeMode)) ? String(initialTimeMode) : "120";
  let board = null;
  let foundWords = []; // [{ upper, display, score, item, isGeptCore, baseWord }]
  let foundSet = new Set();
  let totalScore = 0;
  let selectedPath = []; // [{ r, c }]
  let typedBuffer = "";
  let statusBanner = { text: "拖曳、逐格點擊或直接鍵盤打字（至少 3 字母）", tone: "muted" };
  let hintCell = null; // { r, c }
  let hintTimer = null;
  let hintsUsed = 0;

  let finished = false;
  let rewardGranted = false;
  let earnedPts = 0;
  let reviewFilter = "all"; // "all" | "found" | "missed"
  let reviewActiveWord = "";
  let reviewPath = [];

  let timerInterval = null;
  let remainingSeconds = Number(currentTimeMode) || 0;
  let elapsedSeconds = 0;

  // 拖曳互動暫存狀態
  let pointerActive = false;
  let pointerDownCell = null;
  let dragDidMove = false;

  const clearTimers = () => {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
  };

  const getPriorityWordsForLib = (libId) => {
    if (!masteryConfig || !libId || libId === SYSTEM_LIBRARY_ID) return null;
    const meta = getLibraryMeta(masteryConfig, libId);
    if (meta.isSystem) return null;
    const idSet = new Set(meta.ids || []);
    const subset = fullBank.filter((w) => idSet.has(w._idKey));
    return subset.length > 0 ? subset : null;
  };

  const startClock = () => {
    clearTimers();
    const limitSec = Number(currentTimeMode) || 0;
    remainingSeconds = limitSec;
    elapsedSeconds = 0;

    timerInterval = setInterval(() => {
      if (finished) { clearTimers(); return; }
      elapsedSeconds++;
      const clockEl = stageEl.querySelector("#bg-clock-text");
      const clockBox = stageEl.querySelector("#bg-clock-pill");

      if (limitSec > 0) {
        remainingSeconds = Math.max(0, limitSec - elapsedSeconds);
        if (clockEl) clockEl.textContent = formatSecClock(remainingSeconds);
        if (clockBox) {
          clockBox.className = remainingSeconds <= 15
            ? "px-3 py-1 rounded-full border text-xs font-mono font-black bg-rose-100 border-cinnabar text-cinnabar animate-pulse"
            : "px-3 py-1 rounded-full border text-xs font-mono font-black bg-paperDark border-[#CFD9E7] text-indigoInk";
        }
        if (remainingSeconds <= 0) {
          finishRound(true);
        }
      } else {
        if (clockEl) clockEl.textContent = formatSecClock(elapsedSeconds);
      }
    }, 1000);
  };

  const initNewRound = () => {
    clearTimers();
    stopEnglishSpeech();
    const priorityWords = getPriorityWordsForLib(getSelectedLibId());
    board = generateBoggleBoard(fullBank, dict, { priorityWords, size: currentSize });
    foundWords = [];
    foundSet = new Set();
    totalScore = 0;
    selectedPath = [];
    typedBuffer = "";
    statusBanner = { text: "拖曳、逐格點擊或直接鍵盤打字，找出 3 字母以上單字！", tone: "muted" };
    hintCell = null;
    hintsUsed = 0;
    finished = false;
    rewardGranted = false;
    earnedPts = 0;
    reviewFilter = "all";
    reviewActiveWord = "";
    reviewPath = [];
    startClock();
    renderStage();
  };

  const getSelectedWordStr = () => {
    if (selectedPath.length > 0) {
      return selectedPath.map((p) => board.grid[p.r][p.c]).join("");
    }
    return typedBuffer;
  };

  const submitCurrentWord = () => {
    if (finished || !board) return;
    const wordUpper = getSelectedWordStr().toUpperCase().replace(/[^A-Z]/g, "");
    selectedPath = [];
    typedBuffer = "";

    if (!wordUpper) {
      updateInteractiveBoardDOM();
      return;
    }

    if (wordUpper.length < 3) {
      statusBanner = { text: `「${wordUpper}」太短了，至少需要 3 個字母！`, tone: "warn" };
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    if (foundSet.has(wordUpper)) {
      statusBanner = { text: `「${wordUpper.toLowerCase()}」已經找過囉，試試其他字！`, tone: "warn" };
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    if (!board.solutionsMap.has(wordUpper)) {
      statusBanner = { text: `「${wordUpper.toLowerCase()}」不在本盤合法單字中`, tone: "error" };
      window.SoundFX?.playWrong?.();
      updateInteractiveBoardDOM();
      return;
    }

    // 命中合法單字！
    const entry = board.entries.get(wordUpper) || { upper: wordUpper, display: wordUpper.toLowerCase(), isGeptCore: false, item: null, baseWord: "" };
    const pts = calcBoggleWordScore(wordUpper);
    foundSet.add(wordUpper);
    totalScore += pts;
    foundWords.unshift({
      upper: wordUpper,
      display: entry.display || wordUpper.toLowerCase(),
      score: pts,
      item: entry.item || null,
      isGeptCore: Boolean(entry.isGeptCore),
      baseWord: entry.baseWord || ""
    });

    const zhPreview = entry.item ? getWordZh(entry.item) : "";
    statusBanner = {
      text: `🎉 找到 ${entry.display || wordUpper.toLowerCase()}${zhPreview ? `（${zhPreview}）` : ""}！+${pts} 分`,
      tone: "success"
    };
    window.SoundFX?.playCorrect?.();

    // 若全盤所有字都找齊，直接歡呼結算
    if (foundSet.size >= board.totalWords) {
      finishRound(false);
      return;
    }
    renderStage();
  };

  const finishRound = async (fromTimeout = false) => {
    if (finished) return;
    finished = true;
    clearTimers();
    selectedPath = [];
    typedBuffer = "";
    hintCell = null;

    if (!rewardGranted) {
      rewardGranted = true;
      const rawPts = calcBoggleRewardPoints(totalScore, foundWords.length);
      earnedPts = rawPts;
      if (rawPts > 0) {
        window.SoundFX?.playVictory?.();
        try {
          if (store?.awardPoints) {
            const awardRes = await store.awardPoints("game", rawPts);
            earnedPts = Number(awardRes?.earnedPoints ?? 0);
            await store.updateProfile((p) => {
              p.practiceStats = p.practiceStats || {};
              p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
            }, "game:boggle");
            if (awardRes?.capped) {
              window.showToast?.(`📊 今日單字遊戲點數已達上限（本局實得 +${earnedPts} pts），明天 00:00 重置！`, "info");
            }
          } else if (store?.updateProfile) {
            await store.updateProfile((p) => {
              p.points = Number(p.points || 0) + earnedPts;
              p.practiceStats = p.practiceStats || {};
              p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
            }, "game:boggle");
          }
          const uid = getActiveUserId();
          const latestPts = store?.getState?.()?.profile?.points;
          if (uid && uid !== "GUEST" && uid !== "50TEST" && db && typeof latestPts === "number") {
            await db.ref(`licenses/${uid}`).update({ coins: latestPts }).catch(() => {});
          }
          window.forceSyncHeaderFromStore?.();
        } catch {}
      } else {
        window.SoundFX?.playTap?.();
      }

      if (fromTimeout) {
        window.showToast?.(`⏱️ 時間到！共找到 ${foundWords.length} 個單字，總分 ${totalScore} 分${earnedPts > 0 ? `（+${earnedPts} pts）` : ""}！`, "info");
      } else if (earnedPts > 0) {
        window.showToast?.(`🎉 結算完成！共找到 ${foundWords.length} 字，獲得 +${earnedPts} pts！`, "success");
      }
    }

    renderStage();
  };

  const computeSvgPolylinePoints = (pathArr) => {
    if (!Array.isArray(pathArr) || pathArr.length < 2) return "";
    return pathArr.map((p) => `${p.c * 100 + 50},${p.r * 100 + 50}`).join(" ");
  };

  /**
   * 輕量更新棋盤高亮、SVG 連線與頂部拼字條（拖曳與打字時零閃爍、絕不中斷指標事件！）
   */
  const updateInteractiveBoardDOM = () => {
    const activePath = finished ? reviewPath : selectedPath;
    const pathIndexMap = new Map();
    activePath.forEach((p, idx) => pathIndexMap.set(`${p.r}_${p.c}`, idx));
    const lastCell = activePath.length > 0 ? activePath[activePath.length - 1] : null;

    // 1. 更新 SVG 連線
    const poly = stageEl.querySelector("#bg-svg-poly");
    if (poly) {
      poly.setAttribute("points", computeSvgPolylinePoints(activePath));
    }

    // 2. 更新 16 顆字母格樣式
    stageEl.querySelectorAll("[data-bg-r]").forEach((tile) => {
      const r = Number(tile.getAttribute("data-bg-r"));
      const c = Number(tile.getAttribute("data-bg-c"));
      const key = `${r}_${c}`;
      const idx = pathIndexMap.has(key) ? pathIndexMap.get(key) : -1;
      const isSelected = idx !== -1;
      const isLast = Boolean(lastCell && lastCell.r === r && lastCell.c === c);
      const isHint = Boolean(!finished && hintCell && hintCell.r === r && hintCell.c === c);
      const isAdjacentNeighbor = Boolean(!finished && !isSelected && lastCell && areCellsAdjacent(lastCell, { r, c }));

      const stepEl = tile.querySelector(".bg-step-num");
      if (stepEl) {
        if (isSelected) {
          stepEl.textContent = String(idx + 1);
          stepEl.classList.remove("hidden");
        } else {
          stepEl.textContent = "";
          stepEl.classList.add("hidden");
        }
      }

      let cls = "bg-white border-[#CFD9E7] border-b-[#B5C4D8] text-indigoInk hover:border-indigoInk/60";
      if (finished && isSelected) {
        const wasFound = foundSet.has(reviewActiveWord);
        cls = wasFound
          ? "bg-jade border-emerald-800 border-b-emerald-950 text-white scale-[1.04] shadow-md ring-2 ring-amber-300"
          : "bg-indigoLight border-indigoInk border-b-slate-900 text-white scale-[1.04] shadow-md ring-2 ring-amber-300";
      } else if (isSelected) {
        cls = isLast
          ? "bg-indigoInk border-amber-400 border-b-slate-950 text-white scale-[1.05] shadow-lg ring-2 ring-amber-400/90"
          : "bg-indigoInk border-indigoInk border-b-slate-950 text-white scale-[1.02] shadow-md";
      } else if (isHint) {
        cls = "bg-amber-200 border-cinnabar border-b-rose-700 text-cinnabar ring-4 ring-amber-300 animate-pulse";
      } else if (isAdjacentNeighbor) {
        cls = "bg-amber-50/90 border-amber-300 border-b-amber-400 text-indigoInk";
      }

      const tileTextCls = board.size === 3 ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl";
      tile.className = `relative z-20 aspect-square rounded-2xl border-2 border-b-4 font-serif ${tileTextCls} font-black flex items-center justify-center select-none cursor-pointer transition-transform duration-100 ${cls}`;
    });

    // 3. 更新拼字顯示條與回饋文字
    const wordDisplayEl = stageEl.querySelector("#bg-current-word");
    const wordScoreEl = stageEl.querySelector("#bg-current-pts");
    const statusEl = stageEl.querySelector("#bg-status-banner");
    const curWord = getSelectedWordStr();

    if (wordDisplayEl) {
      wordDisplayEl.textContent = curWord ? curWord.split("").join(" ") : "—";
      wordDisplayEl.className = curWord
        ? "font-mono text-xl sm:text-2xl font-black tracking-widest text-indigoInk"
        : "font-mono text-lg font-bold text-slate-300";
    }
    if (wordScoreEl) {
      const p = calcBoggleWordScore(curWord);
      wordScoreEl.textContent = curWord.length >= 3 ? `+${p}分` : "";
      wordScoreEl.classList.toggle("hidden", curWord.length < 3);
    }
    if (statusEl) {
      const toneCls = statusBanner.tone === "success"
        ? "bg-emerald-50 border-emerald-300 text-jade"
        : statusBanner.tone === "error"
          ? "bg-rose-50 border-rose-200 text-cinnabar"
          : statusBanner.tone === "warn"
            ? "bg-amber-50 border-amber-300 text-amber-900"
            : "bg-paper border-[#D8E0EB] text-mutedText";
      statusEl.className = `px-3.5 py-2 rounded-xl border text-xs font-black text-center transition ${toneCls}`;
      statusEl.textContent = statusBanner.text;
    }
  };

  // 全域指標放開與鍵盤事件
  const handleGlobalPointerUp = () => {
    if (!pointerActive) return;
    pointerActive = false;
    const startCell = pointerDownCell;
    const moved = dragDidMove;
    pointerDownCell = null;
    dragDidMove = false;

    if (finished || !board || !startCell) return;

    if (moved) {
      // 拖曳完成放開：直接自動送出
      submitCurrentWord();
      return;
    }

    // 單純點擊（逐格點選模式）
    typedBuffer = "";
    const len = selectedPath.length;
    if (len === 0) {
      selectedPath = [startCell];
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    const last = selectedPath[len - 1];
    // 再點最後一格：若已 >= 3 字母直接送出，否則取消選取
    if (last.r === startCell.r && last.c === startCell.c) {
      if (len >= 3) submitCurrentWord();
      else {
        selectedPath = [];
        updateInteractiveBoardDOM();
      }
      return;
    }

    // 點倒數第二格：退回一步
    if (len >= 2 && selectedPath[len - 2].r === startCell.r && selectedPath[len - 2].c === startCell.c) {
      selectedPath.pop();
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    const alreadyIn = selectedPath.some((p) => p.r === startCell.r && p.c === startCell.c);
    if (!alreadyIn && areCellsAdjacent(last, startCell)) {
      selectedPath.push(startCell);
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    // 點不相鄰格：重新以該格作為起點
    selectedPath = [startCell];
    window.SoundFX?.playTap?.();
    updateInteractiveBoardDOM();
  };

  const handleGlobalKeydown = (e) => {
    if (finished || !board || stageEl.classList.contains("hidden")) return;
    if (document.getElementById("gept-word-detail-modal")) return;
    const tag = String(e.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (/^[a-zA-Z]$/.test(e.key)) {
      e.preventDefault();
      const nextStr = (typedBuffer || getSelectedWordStr()) + e.key.toUpperCase();
      const matchedPath = findPathForPrefixOnBoard(board.grid, nextStr);
      if (matchedPath.length > 0) {
        typedBuffer = nextStr;
        selectedPath = matchedPath;
        window.SoundFX?.playTap?.();
        updateInteractiveBoardDOM();
      } else {
        statusBanner = { text: `盤面上沒有相鄰路徑可接出「${nextStr}」`, tone: "warn" };
        updateInteractiveBoardDOM();
      }
    } else if (e.key === "Backspace") {
      e.preventDefault();
      const cur = typedBuffer || getSelectedWordStr();
      if (cur.length > 0) {
        const nextStr = cur.slice(0, -1);
        typedBuffer = nextStr;
        selectedPath = nextStr ? findPathForPrefixOnBoard(board.grid, nextStr) : [];
        updateInteractiveBoardDOM();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      submitCurrentWord();
    } else if (e.key === "Escape") {
      e.preventDefault();
      selectedPath = [];
      typedBuffer = "";
      updateInteractiveBoardDOM();
    }
  };

  const removeHoverTooltip = () => {
    document.getElementById("bg-hover-zh-tip")?.remove();
  };

  const showHoverTooltip = (anchorEl, text) => {
    removeHoverTooltip();
    const clean = String(text || "").trim();
    if (!anchorEl || !clean) return;
    const tip = document.createElement("div");
    tip.id = "bg-hover-zh-tip";
    tip.className = "fixed z-[110] pointer-events-none px-3 py-1.5 rounded-xl bg-indigoInk text-white text-xs font-bold shadow-xl border border-amber-300/60 max-w-[260px] text-center leading-snug animate-fade-in";
    tip.textContent = clean;
    document.body.appendChild(tip);

    const rect = anchorEl.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, left));
    let top = rect.top - tipRect.height - 8;
    if (top < 8) top = rect.bottom + 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };

  const cleanupAll = () => {
    clearTimers();
    stopEnglishSpeech();
    removeHoverTooltip();
    window.removeEventListener("pointerup", handleGlobalPointerUp);
    window.removeEventListener("pointercancel", handleGlobalPointerUp);
    document.removeEventListener("keydown", handleGlobalKeydown);
  };

  if (typeof registerCleanup === "function") registerCleanup(cleanupAll);
  window.addEventListener("pointerup", handleGlobalPointerUp);
  window.addEventListener("pointercancel", handleGlobalPointerUp);
  document.addEventListener("keydown", handleGlobalKeydown);

  const renderStage = () => {
    const limitSec = Number(currentTimeMode) || 0;
    const clockDisplay = limitSec > 0 ? formatSecClock(remainingSeconds) : formatSecClock(elapsedSeconds);
    const rateNow = getSessionRate();

    // 依字長計算已找到數量（僅顯示數字統計，不洩漏任何單字）
    const foundByLen = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
    foundWords.forEach((fw) => {
      const b = Math.min(7, Math.max(3, fw.upper.length));
      foundByLen[b]++;
    });

    const lengthBuckets = [3, 4, 5, 6, 7].filter((len) => board.byLength[len] > 0);

    // 結算用分組列表
    let reviewGroupsHtml = "";
    if (finished) {
      const allSorted = [...board.solutionsMap.keys()].sort((a, b) => {
        if (b.length !== a.length) return b.length - a.length;
        return a.localeCompare(b);
      });
      const filtered = allSorted.filter((w) => {
        if (reviewFilter === "found") return foundSet.has(w);
        if (reviewFilter === "missed") return !foundSet.has(w);
        return true;
      });
      const grouped = new Map();
      filtered.forEach((w) => {
        const key = w.length >= 7 ? 7 : w.length;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(w);
      });

      const order = [7, 6, 5, 4, 3].filter((k) => grouped.has(k));
      if (order.length === 0) {
        reviewGroupsHtml = `<div class="py-8 text-center text-xs text-mutedText font-bold">此分類下沒有單字。</div>`;
      } else {
        reviewGroupsHtml = order.map((lenKey) => {
          const list = grouped.get(lenKey);
          const heading = lenKey >= 7 ? "7 字母以上 (+10分)" : `${lenKey} 字母 (+${calcBoggleWordScore("A".repeat(lenKey))}分)`;
          return `
            <div class="space-y-1.5">
              <div class="text-[11px] font-black text-indigoInk flex items-center justify-between px-1 pb-1 border-b border-emerald-200/70">
                <span>${heading}</span>
                <span class="font-mono text-mutedText">${list.length} 字</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${list.map((up) => {
                  const isFound = foundSet.has(up);
                  const isPicked = reviewActiveWord === up;
                  const entry = board.entries.get(up) || { display: up.toLowerCase(), item: null, isGeptCore: false };
                  const isGept = Boolean(entry.item);
                  const extItem = !isGept ? lookupExternalWordSync(up) : null;
                  const zh = isGept ? getWordZh(entry.item) : (extItem?.zh || "");
                  const detailId = isGept ? entry.item._idKey : (extItem?._idKey || makeExternalIdKey(entry.display));
                  const detailWord = entry.baseWord || entry.display;
                  const tipText = zh ? `${zh}（點右側書本看${isGept ? "GEPT特別詳解" : "中英對照"}）` : `點擊查看棋盤路徑`;
                  return `
                    <div data-bg-tip="${escapeHtml(tipText)}" class="bg-tip-target inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition ${
                      isPicked
                        ? "bg-amber-50 border-amber-400 ring-2 ring-amber-300/60"
                        : isFound
                          ? "bg-emerald-50 border-emerald-300"
                          : "bg-white border-[#D8E0EB]"
                    }">
                      <button type="button" data-review-word="${escapeHtml(up)}" class="bg-review-word-btn cursor-pointer inline-flex items-center gap-1">
                        ${isFound ? `<i class="fa-solid fa-check text-[9px] text-jade"></i>` : ""}
                        ${isGept ? `<span class="text-[10px] leading-none">⭐</span>` : ""}
                        <span class="font-black text-xs sm:text-sm text-indigoInk hover:text-cinnabar">${escapeHtml(entry.display)}</span>
                      </button>
                      <button type="button" data-word-detail-id="${escapeHtml(detailId)}" data-word-detail-word="${escapeHtml(detailWord)}" title="${isGept ? "查看 GEPT 特別詳解" : "查看中英對照"}" class="w-4 h-4 rounded bg-indigo-50 hover:bg-indigoInk text-indigoInk hover:text-white flex items-center justify-center text-[9px] shrink-0 cursor-pointer transition">
                        <i class="fa-solid fa-book-open"></i>
                      </button>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          `;
        }).join("");
      }
    }

    // 遊玩中：依字長分組、高密度緊湊單字膠囊（一行可排 6~10 字一目了然；滑鼠移過顯示中文，點擊開詳解）
    let foundGroupsHtml = "";
    if (!finished && foundWords.length > 0) {
      const fMap = new Map();
      foundWords.forEach((fw) => {
        const k = fw.upper.length >= 7 ? 7 : Math.max(3, fw.upper.length);
        if (!fMap.has(k)) fMap.set(k, []);
        fMap.get(k).push(fw);
      });
      const fOrder = [7, 6, 5, 4, 3].filter((k) => fMap.has(k));
      foundGroupsHtml = fOrder.map((lenKey) => {
        const list = fMap.get(lenKey);
        const heading = lenKey >= 7 ? "7 字母以上" : `${lenKey} 字母`;
        return `
          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px] font-black text-indigoInk px-0.5 pb-0.5 border-b border-[#E9EFF6]">
              <span>${heading}（${list.length}）</span>
              <span class="font-mono text-jade">+${calcBoggleWordScore("A".repeat(lenKey))}分</span>
            </div>
            <div class="flex flex-wrap gap-1.5 pt-0.5">
              ${list.map((fw) => {
                const isGept = Boolean(fw.item);
                const extItem = !isGept ? lookupExternalWordSync(fw.upper) : null;
                const zh = isGept ? getWordZh(fw.item) : (extItem?.zh || "");
                const detailId = isGept ? fw.item._idKey : (extItem?._idKey || makeExternalIdKey(fw.display));
                const detailWord = fw.baseWord || fw.display;
                const tipText = isGept
                  ? `${zh ? `${zh} · ` : ""}⭐GEPT 重點字（點擊看特別詳解）`
                  : `${zh ? `${zh} · ` : ""}+${fw.score} 分 · 點擊看中英對照`;
                return `
                  <button
                    type="button"
                    data-word-detail-id="${escapeHtml(detailId)}"
                    data-word-detail-word="${escapeHtml(detailWord)}"
                    data-bg-tip="${escapeHtml(tipText)}"
                    title="${escapeHtml(zh || fw.display)}"
                    class="bg-tip-target inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 border ${isGept ? "border-amber-300" : "border-emerald-300"} hover:border-indigoInk font-black text-xs sm:text-sm text-indigoInk hover:text-cinnabar shadow-xs transition cursor-pointer"
                  >${isGept ? `<span class="text-[10px] leading-none">⭐</span>` : ""}<span>${escapeHtml(fw.display)}</span></button>
                `;
              }).join("")}
            </div>
          </div>
        `;
      }).join("");
    }

    stageEl.innerHTML = `
      <!-- 頂部控制列 -->
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
        <button type="button" id="bg-back" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
          ← 返回遊戲選單
        </button>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <select id="bg-size-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
            ${BOGGLE_SIZES.map((s) => `<option value="${s.size}" ${s.size === currentSize ? "selected" : ""}>${s.label}</option>`).join("")}
          </select>
          <select id="bg-time-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
            ${BOGGLE_TIME_MODES.map((m) => `<option value="${m.key}" ${m.key === currentTimeMode ? "selected" : ""}>${m.label}</option>`).join("")}
          </select>
          <select id="bg-stage-lib-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-bold text-indigoInk cursor-pointer max-w-[180px]"></select>
          ${renderRateSelectHtml("bg-rate-sel", rateNow)}
        </div>

        <div class="flex items-center gap-2">
          <span id="bg-clock-pill" class="px-3 py-1 rounded-full border text-xs font-mono font-black ${
            limitSec > 0 && remainingSeconds <= 15 && !finished
              ? "bg-rose-100 border-cinnabar text-cinnabar animate-pulse"
              : "bg-paperDark border-[#CFD9E7] text-indigoInk"
          }">
            <i class="fa-regular fa-clock mr-1"></i><span id="bg-clock-text">${clockDisplay}</span>
          </span>
          <span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-xs font-black">
            <i class="fa-solid fa-star text-amber-600 mr-1"></i>${totalScore} 分
          </span>
        </div>
      </div>

      <!-- 主互動區：左 4×4 棋盤 ＋ 右戰績／結算列表 -->
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(310px,400px)_1fr] gap-5 items-start">
        <!-- 左側：4×4 立體字母盤 -->
        <div class="space-y-3 w-full max-w-[400px] mx-auto lg:mx-0">
          ${!finished ? `
            <!-- 拼字輸入顯示條 -->
            <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-paper border-2 border-[#CFD9E7]">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <span id="bg-current-word" class="font-mono text-lg font-bold text-slate-300">—</span>
                <span id="bg-current-pts" class="hidden px-2 py-0.5 rounded-full bg-emerald-100 text-jade text-[11px] font-black shrink-0"></span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" id="bg-clear-btn" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-mutedText cursor-pointer">清除</button>
                <button type="button" id="bg-submit-btn" class="px-3.5 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black shadow-xs cursor-pointer">送出</button>
              </div>
            </div>
          ` : `
            <div class="px-3.5 py-2.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs font-black text-indigoInk text-center">
              ${reviewActiveWord
                ? `<i class="fa-solid fa-route text-cinnabar mr-1"></i>目前顯示「<strong>${escapeHtml(board.entries.get(reviewActiveWord)?.display || reviewActiveWord.toLowerCase())}</strong>」的連線路徑`
                : `<i class="fa-solid fa-hand-pointer text-gilded mr-1"></i>點擊右側任一單字，這裡就會亮出連線路徑！`}
            </div>
          `}

          <!-- 3×3 / 4×4 盤面容器 ＋ SVG 蜂蜜金連線層 -->
          <div id="bg-board-wrap" class="relative p-3 sm:p-3.5 rounded-3xl bg-paperDark border-2 border-[#CFD9E7] shadow-inner select-none touch-none ${board.size === 3 ? "max-w-[330px] mx-auto" : ""}">
            <div class="relative aspect-square">
              <svg viewBox="0 0 ${board.size * 100} ${board.size * 100}" class="absolute inset-0 w-full h-full pointer-events-none z-10" aria-hidden="true">
                <polyline id="bg-svg-poly" points="" fill="none" stroke="#D49B35" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"></polyline>
              </svg>
              <div class="grid gap-2 sm:gap-2.5 w-full h-full" style="grid-template-columns: repeat(${board.size}, minmax(0, 1fr));">
                ${Array.from({ length: board.size }, (_, r) =>
                  Array.from({ length: board.size }, (_, c) => `
                    <button type="button" data-bg-r="${r}" data-bg-c="${c}" class="relative z-20 aspect-square rounded-2xl border-2 border-b-4 bg-white border-[#CFD9E7] border-b-[#B5C4D8] font-serif ${board.size === 3 ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl"} font-black text-indigoInk flex items-center justify-center select-none cursor-pointer">
                      <span class="bg-step-num hidden absolute top-1 left-1.5 text-[10px] font-sans font-black leading-none opacity-85"></span>
                      <span>${escapeHtml(board.grid[r][c])}</span>
                    </button>
                  `).join("")
                ).join("")}
              </div>
            </div>
          </div>

          ${!finished ? `
            <!-- 即時回饋橫幅 -->
            <div id="bg-status-banner" class="px-3.5 py-2 rounded-xl border text-xs font-black text-center bg-paper border-[#D8E0EB] text-mutedText">
              ${escapeHtml(statusBanner.text)}
            </div>

            <!-- 盤面輔助按鈕列 -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button type="button" id="bg-rotate-btn" class="py-2 px-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-black text-indigoInk cursor-pointer" title="順時針旋轉 90°">
                <i class="fa-solid fa-rotate-right mr-1 text-indigoLight"></i>旋轉 90°
              </button>
              <button type="button" id="bg-hint-btn" class="py-2 px-2 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-xs font-black text-amber-950 cursor-pointer" title="閃爍 1 個未找到單字的起點並給簡短提示">
                <i class="fa-solid fa-lightbulb mr-1 text-amber-600"></i>靈感提示
              </button>
              <button type="button" id="bg-new-btn" class="py-2 px-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer">
                <i class="fa-solid fa-shuffle mr-1"></i>換新盤
              </button>
              <button type="button" id="bg-finish-btn" class="py-2 px-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer">
                <i class="fa-solid fa-flag-checkered mr-1"></i>結束揭曉
              </button>
            </div>
          ` : `
            <div class="flex gap-2">
              <button type="button" id="bg-done-menu" class="flex-1 py-2.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">回遊戲選單</button>
              <button type="button" id="bg-done-next" class="flex-1 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow cursor-pointer btn-storybook">
                <i class="fa-solid fa-rotate-right mr-1"></i>再玩一盤新局
              </button>
            </div>
          `}
        </div>

        <!-- 右側：遊玩中＝純分數與已找到字列表（絕不洩題）；結算後＝全盤寶藏揭曉 -->
        <div class="min-w-0 space-y-3.5">
          ${!finished ? `
            <!-- 各字長外圈圓環進度（數字置中、外圍一環顯示百分比進度） -->
            <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
              <div class="flex items-center justify-between text-xs font-black text-indigoInk">
                <span><i class="fa-solid fa-gem text-gilded mr-1"></i>本盤寶藏進度</span>
                <span class="font-mono text-jade">
                  已找到 ${foundWords.length} / ${board.totalWords} 字（${Math.round((foundWords.length / Math.max(1, board.totalWords)) * 100)}%）
                </span>
              </div>
              <div class="flex flex-wrap items-center justify-around gap-2.5 pt-1">
                ${lengthBuckets.map((len) => {
                  const centerLbl = len >= 7 ? "7+" : `${len}`;
                  const cur = foundByLen[len] || 0;
                  const tot = board.byLength[len] || 0;
                  const pct = tot > 0 ? Math.min(100, Math.round((cur / tot) * 100)) : 0;
                  const done = cur >= tot && tot > 0;
                  const radius = 21;
                  const circ = 2 * Math.PI * radius;
                  const dashOffset = circ * (1 - pct / 100);
                  const strokeColor = done ? "#2E6F5E" : (len >= 5 ? "#D49B35" : "#1B365D");
                  const tipText = `${len >= 7 ? "7 字母以上" : `${len} 字母`}：已找到 ${cur} / ${tot} 字（${pct}%）`;
                  return `
                    <div data-bg-tip="${escapeHtml(tipText)}" class="bg-tip-target flex flex-col items-center gap-1 select-none">
                      <div class="relative w-14 h-14 flex items-center justify-center">
                        <svg viewBox="0 0 52 52" class="w-full h-full -rotate-90" aria-hidden="true">
                          <circle cx="26" cy="26" r="${radius}" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="4.5"></circle>
                          <circle cx="26" cy="26" r="${radius}" fill="none" stroke="${strokeColor}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}" style="transition: stroke-dashoffset 0.35s ease;"></circle>
                        </svg>
                        <span class="absolute font-mono font-black text-base leading-none ${done ? "text-jade" : "text-indigoInk"}">${centerLbl}</span>
                      </div>
                      <span class="text-[10px] font-mono font-black ${done ? "text-jade" : "text-mutedText"}">${cur}/${tot}</span>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>

            <!-- 已找到的單字紀錄（只留單字、3欄分組；滑鼠移過顯示中文，點擊開詳解） -->
            <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
              <div class="flex items-center justify-between gap-2 text-xs font-black text-indigoInk pb-2 border-b border-[#E9EFF6]">
                <span><i class="fa-solid fa-list-check text-jade mr-1"></i>已找到的單字（${foundWords.length}）</span>
                <span class="text-[11px] text-mutedText font-bold">移過看中文 · 點擊看詳解</span>
              </div>
              ${foundWords.length === 0 ? `
                <div class="py-10 text-center space-y-1.5 text-mutedText">
                  <div class="text-2xl opacity-60"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
                  <p class="text-xs font-bold">在左側 ${board.size}×${board.size} 盤面上滑動連線、逐格點擊或直接鍵盤打字！</p>
                  <p class="text-[11px]">支援上下左右與四斜角（8 方向）相鄰字母，每格不可重複經過。</p>
                </div>
              ` : `
                <div class="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                  ${foundGroupsHtml}
                </div>
              `}
            </div>
          ` : `
            <!-- 結算回顧：全盤所有寶藏單字 -->
            <div class="p-4 sm:p-5 rounded-2xl bg-emerald-50/60 border-2 border-emerald-300 space-y-3.5">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-200">
                <div>
                  <h3 class="font-serif text-lg sm:text-xl font-black text-indigoInk">🏆 本局結算・全盤寶藏揭曉</h3>
                  <div class="text-xs font-bold text-mutedText mt-0.5">
                    找到 <strong class="text-jade">${foundWords.length}</strong> / ${board.totalWords} 字（${Math.round((foundWords.length / Math.max(1, board.totalWords)) * 100)}%）· 得分 <strong class="text-cinnabar">${totalScore}</strong> 分${hintsUsed > 0 ? ` · 使用提示 ${hintsUsed} 次` : ""}
                  </div>
                </div>
                <span class="px-3 py-1.5 rounded-full bg-amber-100 border border-amber-400 text-amber-950 text-xs font-black">
                  <i class="fa-solid fa-coins text-amber-600 mr-1"></i>+${earnedPts} pts
                </span>
              </div>

              <!-- 篩選頁籤 -->
              <div class="flex flex-wrap gap-1.5 text-xs">
                ${[
                  { k: "all", l: `全部 (${board.totalWords})` },
                  { k: "found", l: `已找到 (${foundWords.length})` },
                  { k: "missed", l: `錯過的寶藏 (${Math.max(0, board.totalWords - foundWords.length)})` }
                ].map((t) => `
                  <button type="button" data-review-filter="${t.k}" class="px-3 py-1 rounded-xl font-black border cursor-pointer ${
                    reviewFilter === t.k ? "bg-indigoInk text-white border-indigoInk" : "bg-white text-indigoInk border-[#CFD9E7] hover:bg-paperDark"
                  }">${t.l}</button>
                `).join("")}
              </div>

              <div class="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                ${reviewGroupsHtml}
              </div>
            </div>
          `}
        </div>
      </div>
    `;

    // 同步題庫下拉選單
    const stageLibSel = stageEl.querySelector("#bg-stage-lib-sel");
    renderLibSelectOptions(stageLibSel);
    if (stageLibSel) {
      stageLibSel.onchange = () => {
        setSelectedLibId(stageLibSel.value || SYSTEM_LIBRARY_ID);
        initNewRound();
      };
    }

    // 綁定頂部控制
    stageEl.querySelector("#bg-back").onclick = () => {
      cleanupAll();
      stageEl.classList.add("hidden");
      menuEl.classList.remove("hidden");
    };

    const sizeSel = stageEl.querySelector("#bg-size-sel");
    if (sizeSel) {
      sizeSel.onchange = (e) => {
        currentSize = Number(e.target.value) === 3 ? 3 : 4;
        initNewRound();
      };
    }

    stageEl.querySelector("#bg-time-sel").onchange = (e) => {
      currentTimeMode = e.target.value;
      initNewRound();
    };

    const rateSel = stageEl.querySelector("#bg-rate-sel");
    if (rateSel) {
      rateSel.onchange = () => {
        const nextR = Number(rateSel.value) || 1.1;
        setSessionRate(nextR);
        window.showToast?.(`遊戲發音語速已調整為 ${formatRateLabel(nextR)}`, "info");
      };
    }

    // 綁定 4×4 棋盤拖曳與點擊互動
    const boardWrap = stageEl.querySelector("#bg-board-wrap");
    if (boardWrap && !finished) {
      boardWrap.querySelectorAll("[data-bg-r]").forEach((tile) => {
        tile.onpointerdown = (e) => {
          if (finished) return;
          e.preventDefault();
          const r = Number(tile.getAttribute("data-bg-r"));
          const c = Number(tile.getAttribute("data-bg-c"));
          pointerActive = true;
          pointerDownCell = { r, c };
          dragDidMove = false;
        };
      });

      boardWrap.onpointermove = (e) => {
        if (!pointerActive || finished || !pointerDownCell) return;
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-bg-r]");
        if (!hit || !boardWrap.contains(hit)) return;

        const r = Number(hit.getAttribute("data-bg-r"));
        const c = Number(hit.getAttribute("data-bg-c"));

        // 檢查是否落在格子內部核心區（讓斜角拖曳超精準，不易誤觸上下左右鄰格）
        const rect = hit.getBoundingClientRect();
        const dx = Math.abs(e.clientX - (rect.left + rect.width / 2));
        const dy = Math.abs(e.clientY - (rect.top + rect.height / 2));
        if (dx > rect.width * 0.42 || dy > rect.height * 0.42) return;

        if (!dragDidMove) {
          if (r === pointerDownCell.r && c === pointerDownCell.c) return;
          if (!areCellsAdjacent(pointerDownCell, { r, c })) return;
          dragDidMove = true;
          typedBuffer = "";
          selectedPath = [pointerDownCell, { r, c }];
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
          return;
        }

        const len = selectedPath.length;
        if (len === 0) return;
        const last = selectedPath[len - 1];
        if (last.r === r && last.c === c) return;

        // 滑回倒數第二格 → 順暢退回一格
        if (len >= 2 && selectedPath[len - 2].r === r && selectedPath[len - 2].c === c) {
          selectedPath.pop();
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
          return;
        }

        const alreadyUsed = selectedPath.some((p) => p.r === r && p.c === c);
        if (!alreadyUsed && areCellsAdjacent(last, { r, c })) {
          selectedPath.push({ r, c });
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
        }
      };
    }

    // 綁定操作鈕
    const clearBtn = stageEl.querySelector("#bg-clear-btn");
    if (clearBtn) {
      clearBtn.onclick = () => {
        selectedPath = [];
        typedBuffer = "";
        updateInteractiveBoardDOM();
      };
    }

    const submitBtn = stageEl.querySelector("#bg-submit-btn");
    if (submitBtn) submitBtn.onclick = () => submitCurrentWord();

    const rotateBtn = stageEl.querySelector("#bg-rotate-btn");
    if (rotateBtn) {
      rotateBtn.onclick = () => {
        board = rotateBoggleBoardCW(board);
        selectedPath = [];
        typedBuffer = "";
        hintCell = null;
        window.SoundFX?.playTap?.();
        renderStage();
      };
    }

    const hintBtn = stageEl.querySelector("#bg-hint-btn");
    if (hintBtn) {
      hintBtn.onclick = () => {
        const unfound = [...board.solutionsMap.keys()].filter((w) => !foundSet.has(w));
        if (unfound.length === 0) return;
        // 優先挑 GEPT 有中文解釋的單字當靈感提示
        const geptUnfound = unfound.filter((w) => board.entries.get(w)?.item);
        const pool = geptUnfound.length > 0 ? geptUnfound : unfound;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        const path = board.solutionsMap.get(pick);
        if (!path || path.length === 0) return;

        hintsUsed++;
        hintCell = { r: path[0].r, c: path[0].c };
        const entry = board.entries.get(pick);
        const zh = entry?.item ? getWordZh(entry.item) : "";
        statusBanner = {
          text: `💡 靈感提示：起點在閃爍格！試找一個 ${pick.length} 字母單字${zh ? `（提示：${zh}）` : ""}`,
          tone: "warn"
        };
        window.SoundFX?.playTap?.();
        updateInteractiveBoardDOM();

        if (hintTimer) clearTimeout(hintTimer);
        hintTimer = setTimeout(() => {
          hintCell = null;
          if (!finished) updateInteractiveBoardDOM();
        }, 3200);
      };
    }

    const newBtn = stageEl.querySelector("#bg-new-btn");
    if (newBtn) newBtn.onclick = () => initNewRound();

    const finishBtn = stageEl.querySelector("#bg-finish-btn");
    if (finishBtn) finishBtn.onclick = () => finishRound(false);

    // 結算頁事件
    const doneMenuBtn = stageEl.querySelector("#bg-done-menu");
    if (doneMenuBtn) {
      doneMenuBtn.onclick = () => {
        cleanupAll();
        stageEl.classList.add("hidden");
        menuEl.classList.remove("hidden");
      };
    }
    const doneNextBtn = stageEl.querySelector("#bg-done-next");
    if (doneNextBtn) doneNextBtn.onclick = () => initNewRound();

    stageEl.querySelectorAll("[data-review-filter]").forEach((btn) => {
      btn.onclick = () => {
        reviewFilter = btn.getAttribute("data-review-filter") || "all";
        renderStage();
      };
    });

    stageEl.querySelectorAll(".bg-review-word-btn").forEach((btn) => {
      btn.onclick = () => {
        const up = btn.getAttribute("data-review-word") || "";
        const path = board.solutionsMap.get(up) || [];
        reviewActiveWord = up;
        reviewPath = path;
        window.SoundFX?.playTap?.();
        renderStage();
      };
    });

    removeHoverTooltip();
    stageEl.querySelectorAll(".bg-tip-target").forEach((el) => {
      el.onmouseenter = () => showHoverTooltip(el, el.getAttribute("data-bg-tip"));
      el.onmouseleave = removeHoverTooltip;
      el.onclick = (e) => {
        // 點開詳解時同時清掉浮動提示
        if (el.hasAttribute("data-word-detail-id")) removeHoverTooltip();
      };
    });

    updateInteractiveBoardDOM();
  };

  initNewRound();
}

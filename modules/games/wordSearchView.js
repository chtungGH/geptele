// modules/games/wordSearchView.js?v=20261210l
// GEPT Oxford Club — Word Search（單字尋寶／字海找字）互動舞台
// 支援：磁吸 8 方向直線拖曳 ＋ 兩點點擊劃線 ＋ 多色半透明螢光筆畫線 ＋ 看英文／看中文雙模式 ＋ A4 紙本找字單列印 ＋ 詳解彈窗

import { escapeHtml } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { SYSTEM_LIBRARY_ID, getLibraryMeta } from "../../assets/js/wordMastery.js?v=20261212a";
import {
  WORDSEARCH_PRESETS,
  generateWordSearchPuzzle,
  snapLineBetween,
  openWordSearchPdfModal
} from "../../assets/js/wordSearchEngine.js?v=20261216b";

export function launchWordSearchGame({
  stageEl,
  menuEl,
  fullBank,
  masteryConfig,
  getSelectedLibId,
  setSelectedLibId,
  renderLibSelectOptions,
  store,
  db,
  getActiveUserId,
  initialPresetKey = "easy",
  registerCleanup
}) {
  let currentPresetKey = WORDSEARCH_PRESETS[initialPresetKey] ? initialPresetKey : "easy";
  let clueMode = "en"; // "en" (看英文找字) | "zh" (看中文找英文)
  let puzzle = null;
  let hintsUsed = 0;
  let revealedAll = false;
  let rewardGranted = false;
  let lastEarnedPoints = 0;
  let hintPenaltyNoPoints = false;
  let hintCell = null;
  let hintTimer = null;

  // 劃線互動狀態（支援拖曳磁吸 ＋ 兩點點擊）
  let pointerActive = false;
  let dragStartCell = null;
  let dragDidMove = false;
  let clickStartCell = null;
  let activeLine = []; // [{ r, c }, ...]
  let statusBanner = { text: "在字海中沿直線拖曳（或先點起點、再點終點）劃出目標單字！", tone: "muted" };

  const removeHoverTooltip = () => {
    document.getElementById("ws-hover-zh-tip")?.remove();
  };

  const showHoverTooltip = (anchorEl, text) => {
    removeHoverTooltip();
    const clean = String(text || "").trim();
    if (!anchorEl || !clean) return;
    const tip = document.createElement("div");
    tip.id = "ws-hover-zh-tip";
    tip.className = "fixed z-[115] pointer-events-none px-3 py-1.5 rounded-xl bg-indigoInk text-white text-xs font-bold shadow-xl border border-amber-300/60 max-w-[260px] text-center leading-snug animate-fade-in";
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

  const clearHintTimer = () => {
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

  const getActiveLibName = () => {
    if (!masteryConfig) return "全系統題庫";
    return getLibraryMeta(masteryConfig, getSelectedLibId()).name || "全系統題庫";
  };

  const initPuzzle = () => {
    clearHintTimer();
    const priorityWords = getPriorityWordsForLib(getSelectedLibId());
    puzzle = generateWordSearchPuzzle(fullBank, currentPresetKey, { priorityWords });
    if (!puzzle) {
      window.showToast?.("可用英文單字數量不足，無法產生找字盤面！", "warn");
      return false;
    }
    hintsUsed = 0;
    revealedAll = false;
    rewardGranted = false;
    lastEarnedPoints = 0;
    hintPenaltyNoPoints = false;
    hintCell = null;
    clickStartCell = null;
    activeLine = [];
    statusBanner = {
      text: `盤面方向：${puzzle.preset.dirDesc}｜拖曳直線或「先點起點、再點終點」劃出單字！`,
      tone: "muted"
    };
    return true;
  };

  const updateLiveOverlayDOM = () => {
    if (!puzzle) return;
    const svgLine = stageEl.querySelector("#ws-active-line");
    if (svgLine) {
      if (activeLine.length >= 2) {
        const s = activeLine[0];
        const e = activeLine[activeLine.length - 1];
        svgLine.setAttribute("x1", String(s.c * 100 + 50));
        svgLine.setAttribute("y1", String(s.r * 100 + 50));
        svgLine.setAttribute("x2", String(e.c * 100 + 50));
        svgLine.setAttribute("y2", String(e.r * 100 + 50));
        svgLine.style.display = "";
      } else {
        svgLine.style.display = "none";
      }
    }

    const activeSet = new Set(activeLine.map((p) => `${p.r}_${p.c}`));
    stageEl.querySelectorAll("[data-ws-r]").forEach((btn) => {
      const r = Number(btn.getAttribute("data-ws-r"));
      const c = Number(btn.getAttribute("data-ws-c"));
      const key = `${r}_${c}`;
      const isStart = Boolean(clickStartCell && clickStartCell.r === r && clickStartCell.c === c);
      const isHint = Boolean(hintCell && hintCell.r === r && hintCell.c === c);
      const isInLine = activeSet.has(key);

      btn.classList.toggle("bg-amber-300/60", isStart && !isInLine);
      btn.classList.toggle("ring-2", isStart || isHint);
      btn.classList.toggle("ring-cinnabar", isHint);
      btn.classList.toggle("ring-amber-500", isStart && !isHint);
      btn.classList.toggle("bg-amber-200/80", isHint);
      btn.classList.toggle("animate-pulse", isHint);
      btn.classList.toggle("text-cinnabar", isHint);
      btn.classList.toggle("scale-110", isInLine);
    });

    const previewEl = stageEl.querySelector("#ws-live-preview");
    if (previewEl) {
      const str = activeLine.map((p) => puzzle.grid[p.r][p.c]).join("");
      previewEl.textContent = str ? str.split("").join(" ") : (clickStartCell ? `起點：${puzzle.grid[clickStartCell.r][clickStartCell.c]}（請點終點格）` : "—");
      previewEl.className = str
        ? "font-mono text-base sm:text-lg font-black tracking-widest text-indigoInk"
        : clickStartCell
          ? "text-xs font-black text-amber-800"
          : "font-mono text-sm font-bold text-slate-300";
    }

    const stEl = stageEl.querySelector("#ws-status-banner");
    if (stEl) {
      const toneCls = statusBanner.tone === "success"
        ? "bg-emerald-50 border-emerald-300 text-jade"
        : statusBanner.tone === "warn"
          ? "bg-amber-50 border-amber-300 text-amber-900"
          : "bg-paper border-[#D8E0EB] text-mutedText";
      stEl.className = `px-3.5 py-2 rounded-xl border text-xs font-black text-center transition ${toneCls}`;
      stEl.textContent = statusBanner.text;
    }
  };

  const evaluateSelectedLine = async (lineCells) => {
    if (!puzzle || !Array.isArray(lineCells) || lineCells.length < 2) return false;
    const strFwd = lineCells.map((p) => puzzle.grid[p.r][p.c]).join("");
    const strRev = [...strFwd].reverse().join("");
    const startP = lineCells[0];
    const endP = lineCells[lineCells.length - 1];

    // 允許順向或逆向劃出同一個單字（只要端點吻合或文字吻合未找目標字）
    const matched = puzzle.placed.find((w) => {
      if (w.found) return false;
      const exactSpan = (w.start.r === startP.r && w.start.c === startP.c && w.end.r === endP.r && w.end.c === endP.c)
        || (w.start.r === endP.r && w.start.c === endP.c && w.end.r === startP.r && w.end.c === startP.c);
      if (exactSpan) return true;
      return (w.upper === strFwd || w.upper === strRev) && w.upper.length === lineCells.length;
    });

    if (!matched) {
      if (lineCells.length >= 3) {
        statusBanner = { text: `「${strFwd.toLowerCase()}」不是本盤目標單字，再仔細找找！`, tone: "warn" };
        window.SoundFX?.playTap?.();
      }
      return false;
    }

    matched.found = true;
    // 若剛好在別處也意外出現同字，更新畫線起終點以符合玩家劃出的位置
    matched.start = lineCells[0];
    matched.end = lineCells[lineCells.length - 1];
    matched.cells = lineCells;
    hintCell = null;

    window.SoundFX?.playCorrect?.();
    statusBanner = {
      text: `🎉 找到 ${matched.word}${matched.zh ? `（${matched.zh}）` : ""}！`,
      tone: "success"
    };

    const allFound = puzzle.placed.every((w) => w.found);
    if (allFound && !revealedAll && !rewardGranted) {
      rewardGranted = true;
      window.SoundFX?.playVictory?.();
      if (hintsUsed > puzzle.preset.hintLimit) {
        hintPenaltyNoPoints = true;
        lastEarnedPoints = 0;
        window.showToast?.(`🎉 尋寶完成！因提示使用 ${hintsUsed} 次（超過上限 ${puzzle.preset.hintLimit} 次），本局不計點數。`, "warn");
      } else {
        const rawPts = puzzle.preset.points;
        lastEarnedPoints = rawPts;
        let wasCapped = false;
        try {
          if (store?.awardPoints) {
            const awardRes = await store.awardPoints("game", rawPts);
            lastEarnedPoints = Number(awardRes?.earnedPoints ?? 0);
            wasCapped = Boolean(awardRes?.capped);
            await store.updateProfile((p) => {
              p.practiceStats = p.practiceStats || {};
              p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
            }, "game:wordsearch");
          } else if (store?.updateProfile) {
            await store.updateProfile((p) => {
              p.points = Number(p.points || 0) + lastEarnedPoints;
              p.practiceStats = p.practiceStats || {};
              p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
            }, "game:wordsearch");
          }
          const uid = getActiveUserId();
          const latestPts = store?.getState?.()?.profile?.points;
          if (uid && uid !== "GUEST" && uid !== "50TEST" && db && typeof latestPts === "number") {
            await db.ref(`licenses/${uid}`).update({ coins: latestPts }).catch(() => {});
          }
          window.forceSyncHeaderFromStore?.();
        } catch {}
        window.showToast?.(
          wasCapped
            ? `🎉 ${puzzle.preset.label} 全部找齊！本局實得 +${lastEarnedPoints} pts（今日單字遊戲點數已達上限）`
            : `🎉 ${puzzle.preset.label} 全部找齊！獲得 +${lastEarnedPoints} pts！`,
          "success"
        );
      }
    }

    renderStage();
    return true;
  };

  const handleGlobalPointerUp = async () => {
    if (!pointerActive) return;
    pointerActive = false;
    const startCell = dragStartCell;
    const moved = dragDidMove;
    const snapped = [...activeLine];
    dragStartCell = null;
    dragDidMove = false;

    if (!puzzle || revealedAll || !startCell) {
      activeLine = [];
      updateLiveOverlayDOM();
      return;
    }

    if (moved) {
      clickStartCell = null;
      activeLine = [];
      const ok = await evaluateSelectedLine(snapped);
      if (!ok) updateLiveOverlayDOM();
      return;
    }

    // 單擊（兩點點擊模式：先點起點、再點終點）
    activeLine = [];
    if (!clickStartCell) {
      clickStartCell = startCell;
      window.SoundFX?.playTap?.();
      updateLiveOverlayDOM();
      return;
    }

    if (clickStartCell.r === startCell.r && clickStartCell.c === startCell.c) {
      clickStartCell = null;
      updateLiveOverlayDOM();
      return;
    }

    const dr = startCell.r - clickStartCell.r;
    const dc = startCell.c - clickStartCell.c;
    const isExactStraight = dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc);
    if (isExactStraight) {
      const line = snapLineBetween(clickStartCell, startCell, puzzle.size);
      clickStartCell = null;
      const ok = await evaluateSelectedLine(line);
      if (!ok) updateLiveOverlayDOM();
    } else {
      // 點的不是同一直線 → 順暢改以該格作為新起點
      clickStartCell = startCell;
      window.SoundFX?.playTap?.();
      updateLiveOverlayDOM();
    }
  };

  const cleanupAll = () => {
    clearHintTimer();
    removeHoverTooltip();
    window.removeEventListener("pointerup", handleGlobalPointerUp);
    window.removeEventListener("pointercancel", handleGlobalPointerUp);
  };

  if (typeof registerCleanup === "function") registerCleanup(cleanupAll);
  window.addEventListener("pointerup", handleGlobalPointerUp);
  window.addEventListener("pointercancel", handleGlobalPointerUp);

  const renderStage = () => {
    if (!puzzle) return;
    const foundCount = puzzle.placed.filter((w) => w.found).length;
    const allDone = foundCount === puzzle.placed.length || revealedAll;
    const vb = puzzle.size * 100;
    const cellFontCls = puzzle.size <= 9
      ? "text-lg sm:text-xl"
      : puzzle.size <= 11
        ? "text-base sm:text-lg"
        : "text-xs sm:text-base";

    // 已找到／已揭曉的多色半透明螢光筆膠囊 SVG 線
    const permanentLinesHtml = puzzle.placed
      .filter((w) => w.found || w.revealed)
      .map((w) => `
        <line
          x1="${w.start.c * 100 + 50}"
          y1="${w.start.r * 100 + 50}"
          x2="${w.end.c * 100 + 50}"
          y2="${w.end.r * 100 + 50}"
          stroke="${w.color}"
          stroke-width="68"
          stroke-linecap="round"
          opacity="${w.revealed && !w.found ? "0.26" : "0.36"}"
        ></line>
      `).join("");

    stageEl.innerHTML = `
      <!-- 頂部控制列 -->
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
        <button type="button" id="ws-back" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
          ← 返回遊戲選單
        </button>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <select id="ws-size-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
            ${Object.values(WORDSEARCH_PRESETS).map((p) => `<option value="${p.key}" ${p.key === currentPresetKey ? "selected" : ""}>${p.label} (+${p.points}pts)</option>`).join("")}
          </select>
          <select id="ws-stage-lib-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-bold text-indigoInk cursor-pointer max-w-[175px]"></select>
          <button type="button" id="ws-toggle-mode" class="px-3 py-1.5 rounded-xl border font-black cursor-pointer ${
            clueMode === "en"
              ? "bg-indigoInk text-white border-indigoInk"
              : "bg-amber-400 text-indigoInk border-amber-500"
          }">
            ${clueMode === "en" ? "👀 看英文找字" : "🧠 看中文找英文"}
          </button>
        </div>

        <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-xs font-black">
          已找到 ${foundCount} / ${puzzle.placed.length} 字
        </span>
      </div>

      <!-- 主互動區：左 N×N 字海盤面 ＋ 右目標單字清單／結算區 -->
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(320px,480px)_1fr] gap-5 items-start">
        <!-- 左側：N×N 字海棋盤 ＋ 半透明螢光筆畫線層 -->
        <div class="space-y-3 w-full max-w-[480px] mx-auto lg:mx-0">
          ${!allDone ? `
            <div class="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-paper border border-[#CFD9E7]">
              <span class="text-[11px] font-bold text-mutedText">目前劃選：</span>
              <span id="ws-live-preview" class="font-mono text-sm font-bold text-slate-300">—</span>
              <span class="text-[11px] font-bold text-indigoInk/70">${escapeHtml(puzzle.preset.dirDesc)}</span>
            </div>
          ` : ""}

          <div id="ws-board-wrap" class="relative p-2.5 sm:p-3 rounded-3xl bg-white border-2 border-[#CFD9E7] shadow-inner select-none touch-none">
            <div class="relative aspect-square">
              <!-- 半透明多色螢光筆 SVG 層 -->
              <svg viewBox="0 0 ${vb} ${vb}" class="absolute inset-0 w-full h-full pointer-events-none z-10" aria-hidden="true">
                ${permanentLinesHtml}
                <line id="ws-active-line" x1="0" y1="0" x2="0" y2="0" stroke="#D49B35" stroke-width="68" stroke-linecap="round" opacity="0.46" style="display:none;"></line>
              </svg>
              <!-- 字母格矩陣（背景透明，讓螢光筆在字底透亮顯色） -->
              <div class="grid w-full h-full relative z-20" style="grid-template-columns: repeat(${puzzle.size}, minmax(0, 1fr));">
                ${Array.from({ length: puzzle.size }, (_, r) =>
                  Array.from({ length: puzzle.size }, (_, c) => `
                    <button
                      type="button"
                      data-ws-r="${r}"
                      data-ws-c="${c}"
                      class="aspect-square rounded-lg border border-[#E9EFF6]/80 font-serif font-black text-indigoInk flex items-center justify-center leading-none select-none cursor-pointer transition-transform duration-75 ${cellFontCls}"
                    >${escapeHtml(puzzle.grid[r][c])}</button>
                  `).join("")
                ).join("")}
              </div>
            </div>
          </div>

          ${!allDone ? `
            <div id="ws-status-banner" class="px-3.5 py-2 rounded-xl border text-xs font-black text-center bg-paper border-[#D8E0EB] text-mutedText">
              ${escapeHtml(statusBanner.text)}
            </div>
            <div class="flex flex-wrap justify-center gap-2">
              <button type="button" id="ws-hint-btn" class="px-3.5 py-2 rounded-xl border text-xs font-black cursor-pointer ${
                hintsUsed > puzzle.preset.hintLimit ? "bg-rose-50 border-rose-300 text-cinnabar" : "bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950"
              }">
                <i class="fa-solid fa-lightbulb mr-1"></i>閃爍起點提示（${hintsUsed}/${puzzle.preset.hintLimit}）
              </button>
              <button type="button" id="ws-reveal-btn" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-300 text-cinnabar text-xs font-black cursor-pointer">
                <i class="fa-solid fa-eye mr-1"></i>顯示解答
              </button>
              <button type="button" id="ws-new-btn" class="px-3.5 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs font-bold cursor-pointer">
                <i class="fa-solid fa-shuffle mr-1"></i>換新盤
              </button>
              <button type="button" id="ws-export-pdf-btn" class="px-3.5 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black shadow-sm cursor-pointer btn-storybook" title="輸出 A4 紙本找字 PDF（可選含家長解答卷）">
                <i class="fa-solid fa-file-pdf mr-1"></i>輸出 PDF
              </button>
            </div>
          ` : ""}
        </div>

        <!-- 右側：目標單字清單 ＋ 通關結算卡 -->
        <div class="space-y-4 min-w-0">
          ${allDone ? `
            <div class="p-4 sm:p-5 rounded-2xl ${revealedAll ? "bg-indigo-50/75 border-2 border-indigo-200" : "bg-emerald-50 border-2 border-emerald-300"} space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="font-serif text-lg font-black ${revealedAll ? "text-indigoInk" : "text-emerald-900"}">
                  ${revealedAll ? `📖 已揭曉本盤全部 ${puzzle.placed.length} 個單字位置` : `🎉 太棒了！全部 ${puzzle.placed.length} 個單字尋寶完成！`}
                </h3>
                ${!revealedAll ? (
                  hintPenaltyNoPoints
                    ? `<span class="px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-cinnabar text-xs font-black">提示超限・不計點</span>`
                    : `<span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-400 text-amber-950 text-xs font-black"><i class="fa-solid fa-coins text-amber-600 mr-1"></i>+${lastEarnedPoints} pts</span>`
                ) : `<span class="text-xs font-bold text-mutedText">顯示解答不計點數</span>`}
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="button" id="ws-done-menu" class="px-4 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs sm:text-sm font-bold cursor-pointer">回遊戲選單</button>
                <button type="button" id="ws-done-next" class="px-5 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow cursor-pointer btn-storybook">
                  <i class="fa-solid fa-rotate-right mr-1"></i>挑戰下一盤
                </button>
                <button type="button" id="ws-done-pdf-btn" class="px-4 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-300 text-jade text-xs sm:text-sm font-black cursor-pointer">
                  <i class="fa-solid fa-file-pdf mr-1"></i>輸出 PDF
                </button>
              </div>
            </div>
          ` : ""}

          <!-- 目標尋寶清單 -->
          <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
              <h3 class="text-xs sm:text-sm font-black text-indigoInk">
                <i class="fa-solid fa-compass text-jade mr-1.5"></i>
                ${clueMode === "en" ? `目標單字清單（${foundCount}/${puzzle.placed.length}）` : `看中文找英文特訓（${foundCount}/${puzzle.placed.length}）`}
              </h3>
              <span class="text-[11px] font-bold text-mutedText">
                ${clueMode === "en" ? "移過看中文 · 點擊看詳解" : "找到後點擊可開詳解"}
              </span>
            </div>

            ${clueMode === "en" ? `
              <!-- 經典模式：高密度緊湊單字膠囊 -->
              <div class="flex flex-wrap gap-2">
                ${puzzle.placed.map((w) => {
                  const done = w.found || w.revealed;
                  const tipText = w.zh ? `${w.zh} · 點擊看詳解` : "點擊看詳解";
                  return `
                    <button
                      type="button"
                      data-word-detail-id="${escapeHtml(w.item?._idKey || "")}"
                      data-word-detail-word="${escapeHtml(w.word)}"
                      data-ws-tip="${escapeHtml(tipText)}"
                      class="ws-tip-target inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border-2 font-black text-xs sm:text-sm transition cursor-pointer ${
                        w.found
                          ? "bg-emerald-50 border-emerald-300 text-jade line-through"
                          : w.revealed
                            ? "bg-indigo-50 border-indigo-300 text-indigoInk"
                            : "bg-white hover:bg-indigo-50/70 border-[#CFD9E7] hover:border-indigoInk text-indigoInk shadow-xs"
                      }"
                    >
                      <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${done ? w.color : "#CBD5E1"}"></span>
                      <span>${escapeHtml(w.word)}</span>
                    </button>
                  `;
                }).join("")}
              </div>
            ` : `
              <!-- 特訓模式：看中文找英文卡片 -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                ${puzzle.placed.map((w) => {
                  const done = w.found || w.revealed;
                  if (done) {
                    return `
                      <button
                        type="button"
                        data-word-detail-id="${escapeHtml(w.item?._idKey || "")}"
                        data-word-detail-word="${escapeHtml(w.word)}"
                        class="text-left px-3 py-2 rounded-xl border-2 transition cursor-pointer ${
                          w.found ? "bg-emerald-50 border-emerald-300" : "bg-indigo-50 border-indigo-200"
                        }"
                      >
                        <div class="flex items-center justify-between gap-1.5">
                          <span class="font-black text-sm ${w.found ? "text-jade line-through" : "text-indigoInk"}">${escapeHtml(w.word)}</span>
                          <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${w.color}"></span>
                        </div>
                        <div class="text-[11px] text-mutedText truncate mt-0.5">${escapeHtml(w.zh)}</div>
                      </button>
                    `;
                  }
                  return `
                    <div class="px-3 py-2 rounded-xl bg-white border border-[#CFD9E7] space-y-0.5 shadow-xs">
                      <div class="flex items-center justify-between gap-1.5">
                        <span class="text-xs sm:text-sm font-black text-indigoInk truncate">${escapeHtml(w.zh || "請找單字")}</span>
                        <span class="px-1.5 py-0.5 rounded bg-paperDark text-[10px] font-mono font-black text-mutedText shrink-0">${w.upper.length}字</span>
                      </div>
                      ${w.pos ? `<div class="text-[10px] font-mono text-mutedText">${escapeHtml(w.pos)}</div>` : ""}
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    // 同步題庫下拉選單
    const stageLibSel = stageEl.querySelector("#ws-stage-lib-sel");
    renderLibSelectOptions(stageLibSel);
    if (stageLibSel) {
      stageLibSel.onchange = () => {
        setSelectedLibId(stageLibSel.value || SYSTEM_LIBRARY_ID);
        if (initPuzzle()) renderStage();
      };
    }

    stageEl.querySelector("#ws-back").onclick = () => {
      cleanupAll();
      stageEl.classList.add("hidden");
      menuEl.classList.remove("hidden");
    };

    stageEl.querySelector("#ws-size-sel").onchange = (e) => {
      currentPresetKey = e.target.value;
      if (initPuzzle()) renderStage();
    };

    stageEl.querySelector("#ws-toggle-mode").onclick = () => {
      clueMode = clueMode === "en" ? "zh" : "en";
      window.SoundFX?.playTap?.();
      renderStage();
    };

    const openPdfExport = () => {
      window.SoundFX?.playTap?.();
      openWordSearchPdfModal(puzzle, {
        clueMode,
        libraryName: getActiveLibName(),
        userId: getActiveUserId()
      });
    };

    const exportPdfBtn = stageEl.querySelector("#ws-export-pdf-btn");
    if (exportPdfBtn) exportPdfBtn.onclick = openPdfExport;

    const donePdfBtn = stageEl.querySelector("#ws-done-pdf-btn");
    if (donePdfBtn) donePdfBtn.onclick = openPdfExport;

    // 綁定棋盤磁吸直線拖曳與兩點點擊
    const boardWrap = stageEl.querySelector("#ws-board-wrap");
    if (boardWrap && !allDone) {
      boardWrap.querySelectorAll("[data-ws-r]").forEach((btn) => {
        btn.onpointerdown = (e) => {
          e.preventDefault();
          pointerActive = true;
          dragStartCell = { r: Number(btn.getAttribute("data-ws-r")), c: Number(btn.getAttribute("data-ws-c")) };
          dragDidMove = false;
          activeLine = [dragStartCell];
          updateLiveOverlayDOM();
        };
      });

      boardWrap.onpointermove = (e) => {
        if (!pointerActive || !dragStartCell) return;
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-ws-r]");
        if (!hit || !boardWrap.contains(hit)) return;
        const r = Number(hit.getAttribute("data-ws-r"));
        const c = Number(hit.getAttribute("data-ws-c"));
        if (r !== dragStartCell.r || c !== dragStartCell.c) dragDidMove = true;
        activeLine = snapLineBetween(dragStartCell, { r, c }, puzzle.size);
        updateLiveOverlayDOM();
      };
    }

    // 提示、解答、換盤
    const hintBtn = stageEl.querySelector("#ws-hint-btn");
    if (hintBtn) {
      hintBtn.onclick = () => {
        const target = puzzle.placed.find((w) => !w.found);
        if (!target) return;
        hintsUsed++;
        hintCell = { r: target.start.r, c: target.start.c };
        statusBanner = {
          text: clueMode === "zh"
            ? `💡 提示：「${target.zh}」起點在閃爍格（首字 ${target.upper[0]}，共 ${target.upper.length} 字母）`
            : `💡 提示：「${target.word}」的起點在閃爍格！`,
          tone: "warn"
        };
        window.SoundFX?.playTap?.();
        renderStage();
        clearHintTimer();
        hintTimer = setTimeout(() => {
          hintCell = null;
          updateLiveOverlayDOM();
        }, 3200);
      };
    }

    const revealBtn = stageEl.querySelector("#ws-reveal-btn");
    if (revealBtn) {
      revealBtn.onclick = () => {
        revealedAll = true;
        clickStartCell = null;
        activeLine = [];
        hintCell = null;
        puzzle.placed.forEach((w) => { if (!w.found) w.revealed = true; });
        renderStage();
      };
    }

    const newBtn = stageEl.querySelector("#ws-new-btn");
    if (newBtn) newBtn.onclick = () => { if (initPuzzle()) renderStage(); };

    const doneMenu = stageEl.querySelector("#ws-done-menu");
    if (doneMenu) {
      doneMenu.onclick = () => {
        cleanupAll();
        stageEl.classList.add("hidden");
        menuEl.classList.remove("hidden");
      };
    }
    const doneNext = stageEl.querySelector("#ws-done-next");
    if (doneNext) doneNext.onclick = () => { if (initPuzzle()) renderStage(); };

    // 浮動中文提示
    removeHoverTooltip();
    stageEl.querySelectorAll(".ws-tip-target").forEach((el) => {
      el.onmouseenter = () => showHoverTooltip(el, el.getAttribute("data-ws-tip"));
      el.onmouseleave = removeHoverTooltip;
      el.addEventListener("click", () => removeHoverTooltip());
    });

    updateLiveOverlayDOM();
  };

  if (!initPuzzle()) return;
  menuEl.classList.add("hidden");
  stageEl.classList.remove("hidden");
  renderStage();
}

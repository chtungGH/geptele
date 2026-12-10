// assets/js/quizResultModal.js?v=20261210d
// 英倫牛津學院風測驗結算彈窗（精簡頂部高度＋本回合彙整表＋勾選納入熟練庫＋單字詳解＋發音按鈕）

import { escapeHtml, renderSpeakBtnHtml } from "./firebaseConfig.js?v=20261210d";
import { renderWordDetailBtnHtml } from "./wordDetailModal.js?v=20261210d";
import { confirmCommitMasteredModal, getWordText, getWordZh, getWordPos } from "./wordMastery.js?v=20261210d";

/**
 * 顯示測驗結算與本回合熟練庫彙整勾選彈窗
 * @param {object} options
 * @param {Array<{item:object, isCorrect:boolean, correctTimes:number, threshold:number, alreadyMastered?:boolean}>} [options.testedItems]
 * @param {(selectedIdKeys:string[])=>Promise<void>|void} [options.onCommitMastered]
 */
export function showQuizResultModal(options = {}) {
  const {
    unitName = "GEPT 測驗練習",
    mode = "normal",
    score = 0,
    wrongCount = 0,
    totalQuestions = 0,
    scorePercent = null,
    earnedPoints = 0,
    alreadySubmitted = false,
    libraryName = "全系統題庫",
    testedItems = [],
    primaryText = "再練一輪",
    secondaryText = "返回測驗大廳",
    onCommitMastered = null,
    onPrimary = null,
    onSecondary = null
  } = options;

  const existing = document.getElementById("quiz-result-modal");
  if (existing) existing.remove();

  const total = totalQuestions > 0 ? totalQuestions : Math.max(score + wrongCount, score);
  const accuracy = scorePercent !== null
    ? Math.max(0, Math.min(100, Math.round(Number(scorePercent) || 0)))
    : (total > 0 ? Math.round((score / total) * 100) : 0);

  // 去重保留最後一次作答狀態
  const dedupMap = new Map();
  (testedItems || []).forEach((entry) => {
    if (entry?.item?._idKey) dedupMap.set(entry.item._idKey, entry);
  });
  const reviewList = [...dedupMap.values()];
  const hasReviewList = reviewList.length > 0 && typeof onCommitMastered === "function";
  const readyCount = reviewList.filter((e) => !e.alreadyMastered && e.correctTimes >= e.threshold).length;

  let iconClass = "fa-solid fa-star text-amber-300";
  let headline = "完成本輪練習！";

  if (mode === "infinite") {
    iconClass = score >= 10 ? "fa-solid fa-fire text-amber-300" : "fa-solid fa-heart-crack text-rose-300";
    headline = "挑戰結束！";
  } else if (accuracy === 100 && total > 0) {
    iconClass = "fa-solid fa-trophy text-amber-300";
    headline = "滿分通關！太厲害了！";
  } else if (accuracy >= 80) {
    iconClass = "fa-solid fa-award text-emerald-300";
    headline = "表現優異！完成特訓";
  } else if (accuracy >= 50) {
    iconClass = "fa-solid fa-sparkles text-amber-200";
    headline = "順利完成本輪練習！";
  } else {
    iconClass = "fa-solid fa-book-open text-sky-200";
    headline = "完成練習，繼續加油！";
  }

  if (accuracy >= 60 || score >= 5) window.SoundFX?.playVictory?.();
  else window.SoundFX?.playCoin?.();

  const storeSnap = window.UserStore?.getState?.();
  const currentTotalPoints = Number(storeSnap?.profile?.points ?? 0);
  const pointsText = alreadySubmitted ? "+0" : `+${Number(earnedPoints) || 0}`;

  const reviewSectionHtml = hasReviewList ? `
    <div class="text-left space-y-2 p-3 rounded-2xl bg-paper border border-[#CFD9E7]">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#D8E0EB]">
        <div class="text-xs font-black text-indigoInk flex items-center gap-1.5">
          <i class="fa-solid fa-clipboard-check text-jade"></i>
          <span>本回合彙整（${reviewList.length} 字）・勾選納入「${escapeHtml(libraryName)}」熟練庫</span>
        </div>
        <div class="flex flex-wrap items-center gap-1 text-[11px] font-black">
          <button type="button" id="qrm-sel-all" class="px-2 py-0.5 rounded-lg bg-white border border-[#CFD9E7] hover:border-indigoInk text-indigoInk cursor-pointer">全選</button>
          <button type="button" id="qrm-sel-none" class="px-2 py-0.5 rounded-lg bg-white border border-[#CFD9E7] hover:border-cinnabar text-mutedText hover:text-cinnabar cursor-pointer">全取消</button>
          <button type="button" id="qrm-sel-ready" class="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-300 text-jade hover:bg-emerald-100 cursor-pointer">僅已達標 (${readyCount})</button>
        </div>
      </div>

      <div id="qrm-review-list" class="space-y-1.5 max-h-[42vh] overflow-y-auto pr-1">
        ${reviewList.map((entry) => {
          const it = entry.item;
          const word = getWordText(it);
          const zh = getWordZh(it);
          const pos = getWordPos(it);
          const reached = !entry.alreadyMastered && entry.correctTimes >= entry.threshold;
          const defaultChecked = reached;
          return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition ${
              entry.alreadyMastered
                ? "bg-slate-100 border-[#D8E0EB] opacity-75"
                : reached
                  ? "bg-emerald-50/80 border-emerald-300"
                  : "bg-white border-[#D8E0EB]"
            }">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                  entry.isCorrect ? "bg-emerald-100 text-jade" : "bg-rose-100 text-cinnabar"
                }">
                  <i class="fa-solid ${entry.isCorrect ? "fa-check" : "fa-xmark"}"></i>
                </span>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-black text-sm text-indigoInk">${escapeHtml(word)}</span>
                    ${pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(pos)}</span>` : ""}
                    ${entry.alreadyMastered
                      ? `<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-bold">已在熟練庫</span>`
                      : reached
                        ? `<span class="px-1.5 py-0.5 rounded bg-jade text-white text-[10px] font-black">達標 ${entry.correctTimes}/${entry.threshold}</span>`
                        : `<span class="text-[10px] font-bold text-mutedText">${entry.correctTimes}/${entry.threshold}次</span>`}
                    ${zh ? `<span class="text-[11px] text-mutedText truncate max-w-[160px] sm:max-w-[220px]">${escapeHtml(zh)}</span>` : ""}
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                ${renderSpeakBtnHtml(word, { size: "xs", title: `朗讀 ${word}` })}
                ${renderWordDetailBtnHtml(it._idKey, { word, label: "詳解", size: "xs" })}
                ${entry.alreadyMastered ? `
                  <span class="text-[11px] font-bold text-mutedText px-1">已熟練</span>
                ` : `
                  <label class="flex items-center gap-1 text-[11px] font-black cursor-pointer ${reached ? "text-jade" : "text-indigoInk"} pl-0.5">
                    <input
                      type="checkbox"
                      class="qrm-master-cb w-4 h-4 accent-jade cursor-pointer"
                      data-idkey="${escapeHtml(it._idKey)}"
                      data-ready="${reached ? "1" : "0"}"
                      ${defaultChecked ? "checked" : ""}
                    />
                    <span class="hidden sm:inline">熟練</span>
                  </label>
                `}
              </div>
            </div>
          `;
        }).join("")}
      </div>

      <div class="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-black text-amber-950 flex flex-wrap items-center justify-between gap-2">
        <span><i class="fa-solid fa-layer-group text-amber-600 mr-1"></i>已勾選納入熟練：<strong id="qrm-checked-count" class="text-cinnabar">${readyCount}</strong> 字</span>
        <span class="font-bold text-amber-800">確認離開時套用（總點數 ${currentTotalPoints} pts）</span>
      </div>
    </div>
  ` : `
    <div class="text-center text-xs text-mutedText font-bold">
      成績與積點已自動同步（目前總點數 <strong class="text-indigoInk">${currentTotalPoints}</strong> pts）
    </div>
  `;

  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.id = "quiz-result-modal";
    modal.className = "fixed inset-0 z-[80] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");

    modal.innerHTML = `
      <div class="bg-white rounded-3xl ${hasReviewList ? "max-w-2xl" : "max-w-md"} w-full border border-[#CFD9E7] shadow-2xl overflow-hidden animate-fade-in my-auto max-h-[94vh] flex flex-col">
        <!-- 精簡單列頂部標頭＋內嵌成績摘要（省下大量上方垂直空間） -->
        <div class="bg-gradient-to-r from-indigoInk via-indigoLight to-slate-800 px-4 sm:px-5 py-3 text-white shrink-0 flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-white/15 border border-amber-300/60 flex items-center justify-center text-base shrink-0">
              <i class="${iconClass}"></i>
            </div>
            <div class="min-w-0">
              <h3 class="font-serif text-base sm:text-lg font-black leading-tight truncate">${escapeHtml(headline)}</h3>
              <div class="text-[11px] text-white/80 font-bold truncate">${escapeHtml(unitName)}${libraryName ? ` · ${escapeHtml(libraryName)}` : ""}</div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 text-xs font-black shrink-0">
            <span class="px-2.5 py-1 rounded-xl bg-white/15 border border-white/20">
              答對 <strong class="text-amber-300">${score}</strong>${mode === "infinite" ? "" : `/${total}`}
            </span>
            <span class="px-2.5 py-1 rounded-xl bg-white/15 border border-white/20">
              ${mode === "infinite" ? `錯 <strong class="text-rose-200">${wrongCount}</strong>` : `<strong class="text-emerald-300">${accuracy}%</strong>`}
            </span>
            <span class="px-2.5 py-1 rounded-xl bg-amber-400 text-indigoInk">
              ${pointsText} pts
            </span>
          </div>
        </div>

        <div class="p-3.5 sm:p-4 space-y-3 overflow-y-auto">
          ${reviewSectionHtml}

          <div class="flex flex-col sm:flex-row gap-2 pt-0.5">
            <button type="button" id="qrm-secondary" class="flex-1 py-2.5 rounded-xl bg-paperDark hover:bg-slate-200 text-indigoInk font-bold text-sm border border-[#CFD9E7] cursor-pointer transition">
              ${hasReviewList ? `確認勾選並${escapeHtml(secondaryText)}` : escapeHtml(secondaryText)}
            </button>
            <button type="button" id="qrm-primary" class="flex-1 py-2.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow cursor-pointer btn-storybook">
              ${hasReviewList ? `確認勾選並${escapeHtml(primaryText)}` : escapeHtml(primaryText)}
            </button>
          </div>
        </div>
      </div>
    `;

    const getCheckedIds = () =>
      [...modal.querySelectorAll(".qrm-master-cb:checked")].map((cb) => cb.getAttribute("data-idkey")).filter(Boolean);

    const updateCheckedCount = () => {
      const cntEl = modal.querySelector("#qrm-checked-count");
      if (cntEl) cntEl.textContent = String(getCheckedIds().length);
    };

    if (hasReviewList) {
      modal.querySelectorAll(".qrm-master-cb").forEach((cb) => { cb.onchange = updateCheckedCount; });
      modal.querySelector("#qrm-sel-all").onclick = () => {
        modal.querySelectorAll(".qrm-master-cb").forEach((cb) => { cb.checked = true; });
        updateCheckedCount();
      };
      modal.querySelector("#qrm-sel-none").onclick = () => {
        modal.querySelectorAll(".qrm-master-cb").forEach((cb) => { cb.checked = false; });
        updateCheckedCount();
      };
      modal.querySelector("#qrm-sel-ready").onclick = () => {
        modal.querySelectorAll(".qrm-master-cb").forEach((cb) => {
          cb.checked = cb.getAttribute("data-ready") === "1";
        });
        updateCheckedCount();
      };
    }

    let committing = false;
    const finalizeAndRun = async (actionName, cb) => {
      if (committing) return;
      if (hasReviewList) {
        const picked = getCheckedIds();
        if (picked.length > 0) {
          const pickedNames = picked.map((id) => getWordText(dedupMap.get(id)?.item) || id);
          const ok = await confirmCommitMasteredModal(pickedNames, libraryName);
          if (!ok) return;
        }
        committing = true;
        try {
          if (picked.length > 0) await onCommitMastered(picked);
        } finally {
          modal.remove();
          resolve(actionName);
          if (typeof cb === "function") cb();
        }
        return;
      }
      committing = true;
      modal.remove();
      resolve(actionName);
      if (typeof cb === "function") cb();
    };

    modal.querySelector("#qrm-primary").onclick = () => finalizeAndRun("primary", onPrimary);
    modal.querySelector("#qrm-secondary").onclick = () => finalizeAndRun("secondary", onSecondary);

    document.body.appendChild(modal);
  });
}

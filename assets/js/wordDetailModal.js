// assets/js/wordDetailModal.js?v=20261210d
// 全站共用「單字詳細解說」彈窗（比照成語網頁詳解視窗：隨時查閱單字、詞性、中文釋義、自然發音／慢速、全部生活情境例句）

import {
  escapeHtml,
  getFirebaseDb,
  getSpeechRate,
  formatRateLabel,
  SLOW_SPEECH_RATE,
  stopEnglishSpeech
} from "./firebaseConfig.js?v=20261212a";
import {
  loadSharedWordBank,
  fetchSentencesOnDemand,
  getCachedSentence,
  getWordText,
  getWordZh,
  getWordPos
} from "./wordMastery.js?v=20261212a";
import { lookupExternalWordAsync, isExternalIdKey } from "./externalDict.js?v=20261217a";

let globalDetailBound = false;

function highlightTargetInSentence(sentenceHtmlSafe, fallbackWord = "") {
  const hasParens = /\(([^)]+)\)/.test(sentenceHtmlSafe);
  if (hasParens) {
    return sentenceHtmlSafe.replace(
      /\(([^)]+)\)/g,
      `<span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-indigoInk font-black border border-amber-300">$1</span>`
    );
  }
  if (fallbackWord) {
    const escaped = fallbackWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return sentenceHtmlSafe.replace(
      new RegExp(`\\b(${escaped})\\b`, "ig"),
      `<span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-indigoInk font-black border border-amber-300">$1</span>`
    );
  }
  return sentenceHtmlSafe;
}

function cleanSentencePlain(raw) {
  return String(raw || "").replace(/\(([^)]+)\)/g, "$1").trim();
}

function extractSentencesList(rawObj) {
  const list = [];
  if (!rawObj || typeof rawObj !== "object") return list;
  for (let i = 1; i <= 5; i++) {
    const en = String(rawObj[`sen${i}`] || "").trim();
    const zh = String(rawObj[`sen_zh${i}`] || "").trim();
    if (en) list.push({ en, zh });
  }
  return list;
}

/**
 * 產生全站統一「詳解」按鈕 HTML（透過全域點擊委派自動彈出單字詳解）
 */
export function renderWordDetailBtnHtml(idKey, {
  word = "",
  label = "詳解",
  size = "xs",
  extraClass = ""
} = {}) {
  const cleanId = String(idKey || "").trim();
  const cleanWord = String(word || "").trim();
  if (!cleanId && !cleanWord) return "";
  const sizeCls = size === "sm"
    ? "px-2.5 py-1.5 text-xs gap-1"
    : "px-2 py-1 text-[11px] gap-1";
  return `
    <button
      type="button"
      class="word-detail-trigger inline-flex items-center justify-center rounded-lg font-black transition cursor-pointer select-none border border-indigo-200 bg-indigo-50/85 hover:bg-indigoInk hover:text-white hover:border-indigoInk text-indigoInk shadow-xs ${sizeCls} ${extraClass}"
      data-word-detail-id="${escapeHtml(cleanId)}"
      data-word-detail-word="${escapeHtml(cleanWord)}"
      title="查看單字詳細解說與全部例句"
    >
      <i class="fa-solid fa-book-open-reader"></i>
      <span>${escapeHtml(label)}</span>
    </button>
  `;
}

/**
 * 開啟「單字詳細解說」彈窗
 * @param {object|string} wordOrKey 單字物件（含 _idKey/word/zh/pos）或 idKey／英文單字字串
 * @param {object} [opts]
 * @param {number} [opts.rate] 指定朗讀語速（預設抓全域語速）
 */
export async function openWordDetailModal(wordOrKey, opts = {}) {
  document.getElementById("gept-word-detail-modal")?.remove();
  window.SoundFX?.playTap?.();

  const db = opts.db || getFirebaseDb();
  const rate = Number(opts.rate) || getSpeechRate();
  const rateLabel = formatRateLabel(rate);
  const slowLabel = formatRateLabel(SLOW_SPEECH_RATE);

  let item = null;
  if (wordOrKey && typeof wordOrKey === "object") {
    item = wordOrKey;
  } else {
    const query = String(wordOrKey || "").trim();
    const fallbackWord = String(opts.word || "").trim();
    try {
      const bank = await loadSharedWordBank(db);
      if (query) {
        item = bank.find((w) => w._idKey === query)
          || bank.find((w) => getWordText(w).toLowerCase() === query.toLowerCase());
      }
      if (!item && fallbackWord) {
        item = bank.find((w) => getWordText(w).toLowerCase() === fallbackWord.toLowerCase());
      }
    } catch {}
    if (!item) {
      const customWords = window.UserStore?.getState?.()?.wordMasteryConfig?.customWords || {};
      const qLower = query.toLowerCase();
      const fwLower = fallbackWord.toLowerCase();
      item = customWords[query]
        || Object.values(customWords).find((w) => getWordText(w).toLowerCase() === qLower || (fwLower && getWordText(w).toLowerCase() === fwLower))
        || null;
    }
    if (!item) {
      const lookupTarget = fallbackWord || (isExternalIdKey(query) ? query.replace(/^ext_/, "") : query);
      if (lookupTarget) {
        item = await lookupExternalWordAsync(lookupTarget);
      }
    }
    if (!item && (fallbackWord || query)) {
      const fallbackText = fallbackWord || (isExternalIdKey(query) ? query.replace(/^ext_/, "") : query);
      item = { _idKey: query, word: fallbackText, zh: opts.zh || "", pos: opts.pos || "", isExternal: true };
    }
  }

  if (!item) {
    window.showToast?.("找不到此單字的詳細資料", "warn");
    return;
  }

  const word = getWordText(item) || String(opts.word || item._idKey || "");
  const zh = getWordZh(item) || String(opts.zh || "");
  const pos = getWordPos(item) || String(opts.pos || "");
  const idKey = item._idKey || "";
  const isExternal = Boolean(item.isExternal || isExternalIdKey(idKey));

  const modal = document.createElement("div");
  modal.id = "gept-word-detail-modal";
  modal.className = "fixed inset-0 z-[130] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-fade-in";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");

  modal.innerHTML = `
    <div class="w-full max-w-2xl bg-white rounded-3xl border-2 border-[#CFD9E7] shadow-2xl overflow-hidden flex flex-col max-h-[90vh] my-auto" id="wdm-card">
      <!-- 頂部牛津深藍單字標頭 -->
      <div class="${isExternal ? "bg-gradient-to-r from-slate-700 to-slate-600" : "bg-gradient-to-r from-indigoInk to-indigoLight"} px-5 py-4 text-white flex items-start justify-between gap-3 shrink-0">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            ${isExternal
              ? `<span class="px-2 py-0.5 rounded-full bg-amber-300/20 border border-amber-200/40 text-amber-100 text-[10px] font-black tracking-wider">擴充詞典・中英對照</span>`
              : `<span class="px-2 py-0.5 rounded-full bg-emerald-400/25 border border-emerald-300/50 text-emerald-100 text-[10px] font-black tracking-wider">⭐ GEPT 初級特別詳解</span>`
            }
            ${pos ? `<span class="px-2 py-0.5 rounded-md bg-amber-400/25 border border-amber-300/50 text-amber-200 text-xs font-mono font-black">${escapeHtml(pos)}</span>` : ""}
          </div>
          <div class="flex items-center gap-3 flex-wrap">
            <h3 class="font-serif text-2xl sm:text-3xl font-black tracking-wide break-words">${escapeHtml(word)}</h3>
            <div class="flex items-center gap-1.5">
              <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-indigoInk hover:bg-amber-50 font-black text-xs shadow-sm cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${rate}">
                <i class="fa-solid fa-volume-high"></i>
                <span>朗讀 (${rateLabel})</span>
              </button>
              <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/30 font-bold text-xs cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${SLOW_SPEECH_RATE}">
                <i class="fa-solid fa-ear-listen"></i>
                <span>慢速 (${slowLabel})</span>
              </button>
            </div>
          </div>
        </div>
        <button type="button" id="wdm-close-top" class="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer transition" aria-label="關閉詳解">
          <i class="fa-solid fa-xmark text-base"></i>
        </button>
      </div>

      <!-- 內文：中文解釋 ＋ 生活情境例句 -->
      <div class="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 bg-paper">
        <!-- 核心釋義 -->
        <div class="p-4 rounded-2xl bg-white border border-[#D8E0EB] shadow-xs space-y-1">
          <div class="text-[11px] font-black text-mutedText uppercase tracking-wider flex items-center gap-1.5">
            <i class="fa-solid fa-language text-cinnabar"></i> 中文核心解釋
          </div>
          <div class="text-base sm:text-lg font-black text-inkText leading-relaxed">
            ${escapeHtml(zh || "（暫無中文釋義資料）")}
          </div>
        </div>

        <!-- 生活情境例句區 -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs sm:text-sm font-black text-indigoInk flex items-center gap-1.5">
              <i class="fa-solid fa-comments text-jade"></i> 生活情境例句與發音跟讀
            </h4>
            <span id="wdm-sen-count" class="text-[11px] font-bold text-mutedText">載入例句中...</span>
          </div>
          <div id="wdm-sentences-slot" class="space-y-2.5">
            <div class="p-5 rounded-2xl bg-white border border-[#D8E0EB] text-center text-xs font-bold text-mutedText">
              <i class="fa-solid fa-spinner fa-spin mr-1.5 text-indigoInk"></i>正在載入精選情境例句...
            </div>
          </div>
        </div>
      </div>

      <!-- 底部關閉列 -->
      <div class="px-5 py-3 bg-white border-t border-[#E9EFF6] flex items-center justify-between gap-2 shrink-0">
        <span class="text-[11px] text-mutedText font-bold hidden sm:inline">
          <i class="fa-solid fa-lightbulb text-gilded mr-1"></i>點擊任一句的喇叭按鈕皆可立即跟讀練習
        </span>
        <button type="button" id="wdm-close-bottom" class="ml-auto px-6 py-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-xs sm:text-sm cursor-pointer btn-storybook">
          關閉詳解
        </button>
      </div>
    </div>
  `;

  const closeModal = () => {
    stopEnglishSpeech();
    document.removeEventListener("keydown", onEsc);
    modal.remove();
  };
  const onEsc = (e) => { if (e.key === "Escape") closeModal(); };

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  modal.querySelector("#wdm-close-top").onclick = closeModal;
  modal.querySelector("#wdm-close-bottom").onclick = closeModal;
  document.addEventListener("keydown", onEsc);
  document.body.appendChild(modal);

  // 非同步按需載入例句（非 GEPT 初級擴充字不查詢情境例句）
  const slotEl = modal.querySelector("#wdm-sentences-slot");
  const countEl = modal.querySelector("#wdm-sen-count");

  if (isExternal) {
    if (countEl) countEl.textContent = "非 GEPT 初級字庫";
    if (slotEl) {
      slotEl.innerHTML = `
        <div class="p-4 rounded-2xl bg-amber-50/70 border border-dashed border-amber-300 text-center text-xs text-amber-950 font-bold leading-relaxed">
          此為擴充收錄單字（非 GEPT 初級字庫），僅提供中英文對照翻譯與發音練習，暫無 GEPT 深度詳解、生活情境例句與克漏字。
        </div>
      `;
    }
  } else {
  try {
    let rawSen = idKey ? getCachedSentence(idKey) : null;
    if (!rawSen && idKey && db) {
      await fetchSentencesOnDemand(db, [idKey]);
      rawSen = getCachedSentence(idKey);
    }
    const list = extractSentencesList(rawSen);
    if (!document.body.contains(modal)) return;

    if (list.length === 0) {
      if (countEl) countEl.textContent = "0 句例句";
      if (slotEl) {
        slotEl.innerHTML = `
          <div class="p-4 rounded-2xl bg-white border border-dashed border-[#CFD9E7] text-center text-xs text-mutedText font-bold">
            此單字暫無建檔情境例句，可先點上方喇叭反覆跟讀單字發音！
          </div>
        `;
      }
    } else {
      if (countEl) countEl.textContent = `共 ${list.length} 句精選例句`;
      if (slotEl) {
        slotEl.innerHTML = list.map((s, idx) => {
          const plain = cleanSentencePlain(s.en);
          const highlighted = highlightTargetInSentence(escapeHtml(s.en), word);
          return `
            <div class="p-3.5 rounded-2xl bg-white border border-[#D8E0EB] space-y-2 shadow-xs">
              <div class="flex items-start justify-between gap-2.5">
                <div class="flex items-start gap-2 min-w-0 flex-1">
                  <span class="w-5 h-5 rounded-md bg-paperDark text-indigoInk text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">${idx + 1}</span>
                  <div class="min-w-0 flex-1 space-y-1">
                    <p class="text-sm sm:text-base font-bold text-indigoInk leading-relaxed">${highlighted}</p>
                    ${s.zh ? `<p class="text-xs sm:text-sm text-mutedText leading-relaxed">${escapeHtml(s.zh)}</p>` : ""}
                  </div>
                </div>
                <div class="flex flex-col sm:flex-row items-center gap-1.5 shrink-0">
                  <button type="button" class="speak-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-paper hover:bg-paperDark border border-[#CFD9E7] text-[11px] font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(plain)}" data-speak-rate="${rate}" title="朗讀例句 (${rateLabel})">
                    <i class="fa-solid fa-volume-high"></i>
                    <span>${rateLabel}</span>
                  </button>
                  <button type="button" class="speak-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-paper hover:bg-paperDark border border-[#CFD9E7] text-[11px] font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(plain)}" data-speak-rate="${SLOW_SPEECH_RATE}" title="慢速朗讀例句 (${slowLabel})">
                    <i class="fa-solid fa-ear-listen"></i>
                    <span>${slowLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          `;
        }).join("");
      }
    }
  } catch (err) {
    if (countEl) countEl.textContent = "載入失敗";
    if (slotEl) {
      slotEl.innerHTML = `<div class="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-cinnabar font-bold">例句載入暫時失敗，請稍後再試。</div>`;
    }
  }
  }
}

export function initGlobalWordDetailModal() {
  if (globalDetailBound || typeof window === "undefined") return;
  globalDetailBound = true;

  window.openWordDetailModal = openWordDetailModal;

  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-word-detail-id], [data-word-detail-word]");
    if (!btn) return;
    e.stopPropagation();
    const idKey = btn.getAttribute("data-word-detail-id") || "";
    const word = btn.getAttribute("data-word-detail-word") || "";
    openWordDetailModal(idKey || word, { word });
  });
}

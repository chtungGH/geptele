// modules/profile/wordMasteryPanel.js
// 玩轉 GEPT 英檢學院 — 大水庫（全系統單字庫）與小水庫（最多 10 組自訂個人題庫）全功能管理中心
// 功能：
// 1. 大水庫：獨立熟練門檻、檢視全部／超基礎字（一鍵排除 A, A.M.）／已達標待確認／已熟練、單字發音、獨立重置、A4 列印
// 2. 小水庫（最多 10 組）：新增／更名／刪除、各自獨立熟練門檻、自動從全系統題庫補滿(10~100字) 或 僅手動範圍、
//    單字即時搜尋加入、智慧批次貼上匯入（自動比對＋拼錯建議）、單字發音、獨立重置、A4 純單字清單列印

import { escapeHtml, renderSpeakBtnHtml } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import { printWordListA4 } from "../../assets/js/printSheet.js?v=20261212a";
import {
  loadExternalDict,
  searchExternalWordsSync,
  lookupExternalWordAsync,
  makeExternalIdKey,
  isExternalIdKey,
  cleanWordToken,
  getWordStemCandidates
} from "../../assets/js/externalDict.js?v=20261217d";
import {
  SYSTEM_LIBRARY_ID,
  SYSTEM_LIBRARY_NAME,
  MAX_BATCH_GROUPS,
  MAX_ITEMS_PER_BATCH,
  MIN_FILL_SIZE,
  MAX_FILL_SIZE,
  createDefaultWordMasteryConfig,
  loadSharedWordBank,
  getActiveBatch,
  isDefaultCustomBatch,
  getLibraryMasteryMap,
  setLibraryThreshold,
  setBatchGroupFillConfig,
  reconcileCustomLibraries,
  createBatchGroup,
  renameBatchGroup,
  deleteBatchGroup,
  addWordToActiveBatch,
  addWordsBulkToActiveBatch,
  parseBulkWordText,
  getCombinedWordBank,
  upsertCustomWordsToConfig,
  removeWordFromBatch,
  removeWordsFromBatch,
  saveMasteryConfig,
  setWordExcluded,
  batchSetWordsExcluded,
  commitWordsToMasteredBank,
  confirmCommitMasteredModal,
  resetLibraryMastery,
  clearDeletedLibraryMastery,
  getMasterySummary,
  isInMasteredBank,
  isReadyForMasteredBank,
  isUltraBasicWord,
  getCorrectCount,
  getWordText,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";
import { removeWordsFromAllWrongPools } from "../../assets/js/wrongBook.js?v=20261212a";

const PAGE_SIZE = 40;

const panelUI = {
  mode: "custom", // "system" (大水庫) | "custom" (小水庫)
  words: [],
  isLoadingWords: false,
  // 大水庫篩選
  sysFilterTab: "all", // "all" | "basic" | "ready" | "mastered"
  sysSearch: "",
  sysLimit: PAGE_SIZE,
  // 小水庫搜尋加字 / 批次貼上
  customAddSearch: "",
  bulkOpen: false,
  bulkText: "",
  bulkReportHtml: "",
  bulkPreview: null,
  extDictReady: false,
  selectedBatchWordIds: new Set()
};

function getVisibleBank(words) {
  const limits = window.AccessGate?.getAccessLimits?.();
  if (limits?.isTrial && words.length > limits.wordLimit) {
    return words.slice(0, limits.wordLimit);
  }
  return words;
}

export function renderWordMasterySection(container, state) {
  if (!container) return;

  const cfg = state.wordMasteryConfig || createDefaultWordMasteryConfig();
  const byLib = state.wordMasteryByLibrary || { [SYSTEM_LIBRARY_ID]: state.wordMastery || {} };
  const words = getVisibleBank(panelUI.words);
  const combinedForCustom = getCombinedWordBank(words, cfg);
  const byId = new Map(combinedForCustom.map((w) => [w._idKey, w]));

  const sysMap = getLibraryMasteryMap(byLib, SYSTEM_LIBRARY_ID);
  const sysSummary = getMasterySummary(words, sysMap, cfg.systemThreshold);
  const activeBatch = getActiveBatch(cfg, cfg.activeBatchId);
  const customMap = getLibraryMasteryMap(byLib, activeBatch.id);
  const customWords = activeBatch.ids.map((id) => byId.get(id)).filter(Boolean);
  const customSummary = getMasterySummary(customWords, customMap, activeBatch.threshold);

  const thresholdOpts = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20];
  const fillSizeOpts = [10, 15, 20, 30, 40, 50, 80, 100];

  container.innerHTML = `
    <div class="space-y-5">
      <!-- 標題與大/小水庫主切換 -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E9EFF6]">
        <div>
          <span class="seal-stamp text-[11px] px-2.5 py-0.5">題庫分組管理</span>
          <h3 class="font-serif ui-section-title font-black text-indigoInk mt-1">
            全系統題庫與自訂題庫管理
          </h3>
          <p class="text-xs text-mutedText mt-0.5">
            每個題庫獨立計算熟練次數與熟練門檻；全系統題庫考全範圍，自訂題庫可依段考或弱點自由建組（最多 ${MAX_BATCH_GROUPS} 組）！
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
          <div class="flex items-center gap-1.5 bg-paperDark p-1 rounded-xl border border-[#CFD9E7]">
            <button type="button" id="wm-mode-custom" title="管理最多 ${MAX_BATCH_GROUPS} 組自訂個人題庫（適合學校段考或個別單字特訓）" class="px-3.5 py-2 rounded-lg text-xs font-black transition cursor-pointer ${
              panelUI.mode === "custom" ? "bg-indigoInk text-white shadow-sm" : "text-mutedText hover:text-indigoInk"
            }">
              📝 自訂題庫 (${cfg.batches.length}/${MAX_BATCH_GROUPS})
            </button>
            <button type="button" id="wm-mode-system" title="檢視全系統 GEPT 初級完整單字庫與熟練進度" class="px-3.5 py-2 rounded-lg text-xs font-black transition cursor-pointer ${
              panelUI.mode === "system" ? "bg-indigoInk text-white shadow-sm" : "text-mutedText hover:text-indigoInk"
            }">
              📚 全系統題庫 (${words.length || "載入中"})
            </button>
          </div>
          <button type="button" id="wm-open-wrongbook-btn" title="開啟個人錯題本，檢視答錯紀錄或列印復習單" class="px-3.5 py-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black shadow-sm cursor-pointer btn-storybook">
            <i class="fa-solid fa-bookmark mr-1"></i>開啟我的錯題本 / 列印
          </button>
        </div>
      </div>

      ${panelUI.isLoadingWords && words.length === 0 ? `
        <div class="py-10 text-center text-sm font-bold text-mutedText">
          <i class="fa-solid fa-spinner fa-spin mr-1.5"></i>正在載入雲端 GEPT 單字庫...
        </div>
      ` : panelUI.mode === "custom"
        ? buildCustomReservoirHtml(cfg, activeBatch, customWords, customMap, customSummary, words, thresholdOpts, fillSizeOpts)
        : buildSystemReservoirHtml(cfg, words, sysMap, sysSummary, thresholdOpts)
      }
    </div>
  `;
}

function buildCustomReservoirHtml(cfg, activeBatch, customWords, customMap, summary, allWords, thresholdOpts, fillSizeOpts) {
  const isDefault = isDefaultCustomBatch(cfg, activeBatch.id);
  const batchIdSet = new Set(activeBatch.ids || []);

  // 搜尋單字以加入本自訂題庫（清理句點 ＋ 支援動詞三態原形 ＋ GEPT 優先 ＋ 49,976 字擴充英漢詞典）
  const rawAddSearch = panelUI.customAddSearch.trim();
  const addQLower = rawAddSearch.toLowerCase();
  const cleanedQ = cleanWordToken(addQLower) || addQLower;
  const stemCandidates = new Set(getWordStemCandidates(cleanedQ));
  const geptMatches = cleanedQ
    ? [
        // 原形或精確符合優先
        ...allWords.filter((w) => {
          const word = getWordText(w).toLowerCase();
          return word === cleanedQ || stemCandidates.has(word);
        }),
        ...allWords.filter((w) => {
          const word = getWordText(w).toLowerCase();
          const zh = getWordZh(w).toLowerCase();
          return word !== cleanedQ && !stemCandidates.has(word) && (word.includes(cleanedQ) || zh.includes(cleanedQ));
        })
      ].slice(0, 18)
    : [];
  const geptLowerSet = new Set(allWords.map((w) => getWordText(w).toLowerCase()));
  const extMatches = cleanedQ && geptMatches.length < 18
    ? searchExternalWordsSync(cleanedQ, geptLowerSet, 18 - geptMatches.length)
    : [];
  const addMatches = [...geptMatches, ...extMatches];
  const hasExactAddMatch = cleanedQ && addMatches.some((w) => {
    const wl = getWordText(w).toLowerCase();
    return wl === cleanedQ || stemCandidates.has(wl);
  });
  const canManualCreate = Boolean(cleanedQ && !hasExactAddMatch && /^[a-zA-Z][a-zA-Z\s\-']{0,30}$/.test(cleanedQ));

  return `
    <div class="space-y-4">
      <!-- 小水庫分組切換列 -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          ${cfg.batches.map((b) => {
            const active = b.id === activeBatch.id;
            return `
              <button type="button" data-select-batch="${escapeHtml(b.id)}" title="點擊切換檢視或管理「${escapeHtml(b.name)}」" class="wm-batch-tab px-2.5 py-1 rounded-xl text-xs font-black border transition cursor-pointer ${
                active
                  ? "bg-cinnabar text-white border-cinnabar shadow-sm"
                  : "bg-paper hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
              }">
                📝 ${escapeHtml(b.name)} <span class="opacity-80 font-mono">(${b.ids.length})</span>
              </button>
            `;
          }).join("")}
        </div>
        ${cfg.batches.length < MAX_BATCH_GROUPS ? `
          <button type="button" id="wm-create-batch-btn" title="建立一組新的自訂題庫（例如：段考 Unit 1~3）" class="px-3 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black shadow-sm cursor-pointer">
            <i class="fa-solid fa-plus mr-1"></i>新增自訂題庫
          </button>
        ` : `<span class="text-[11px] font-bold text-mutedText">已達 ${MAX_BATCH_GROUPS} 組上限</span>`}
      </div>

      <!-- 當前小水庫控制卡片 -->
      <div class="p-4 rounded-2xl bg-paper border border-[#CFD9E7] space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[#E9EFF6]">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-serif font-black text-base text-indigoInk">📝 ${escapeHtml(activeBatch.name)}</span>
            <span title="目前本題庫收錄的單字數與上限" class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white border border-[#CFD9E7] text-indigoInk font-mono">
              收錄 ${activeBatch.ids.length} / ${MAX_ITEMS_PER_BATCH} 字
            </span>
            <span title="累計答對已達標並確認移入熟練庫的字數（測驗時不再出題）" class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 border border-emerald-200 text-jade font-mono">
              已熟練 ${summary.masteredBankCount} 字
            </span>
            ${summary.readyCount > 0 ? `
              <button type="button" id="wm-custom-commit-ready" title="將已達本題庫答對門檻的單字一次納入熟練庫（納入後測驗將不再出現）" class="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 cursor-pointer">
                <i class="fa-solid fa-check-double mr-1"></i>確認納入 ${summary.readyCount} 個達標字
              </button>
            ` : ""}
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <button type="button" id="wm-rename-batch-btn" title="修改目前這個自訂題庫的名稱" class="px-2.5 py-1.5 rounded-lg bg-white hover:bg-paperDark text-indigoInk font-bold border border-[#CFD9E7] cursor-pointer">
              <i class="fa-solid fa-pen mr-1"></i>改名
            </button>
            <button type="button" id="wm-print-custom-btn" title="將目前自訂題庫的單字整理成 A4 雙欄清單列印" class="px-2.5 py-1.5 rounded-lg bg-jade hover:bg-emerald-700 text-white font-bold cursor-pointer">
              <i class="fa-solid fa-print mr-1"></i>印 A4 清單
            </button>
            <button type="button" id="wm-reset-custom-btn" title="將本題庫的答對次數與熟練紀錄歸零重考（不刪除題庫內的單字，也不影響其他題庫）" class="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold border border-amber-200 cursor-pointer">
              <i class="fa-solid fa-rotate-left mr-1"></i>重置進度
            </button>
            ${!isDefault ? `
              <button type="button" id="wm-delete-batch-btn" title="永久刪除這個自訂題庫分組與其熟練紀錄" class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-cinnabar font-bold border border-rose-200 cursor-pointer">
                <i class="fa-solid fa-trash mr-1"></i>刪除
              </button>
            ` : ""}
          </div>
        </div>

        <!-- 獨立門檻 ＋ 補題模式設定 -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div title="設定本題庫單字累計答對幾次後即達到熟練標準" class="flex items-center justify-between gap-2 p-3 rounded-xl bg-white border border-[#D8E0EB]">
            <span class="font-bold text-indigoInk">本庫熟練門檻</span>
            <label class="flex items-center gap-1.5 font-bold text-inkText">
              <span>答對</span>
              <select id="wm-custom-threshold" class="bg-paper border border-[#CFD9E7] rounded-lg px-2 py-1 font-black text-cinnabar cursor-pointer">
                ${thresholdOpts.map((n) => `<option value="${n}" ${n === activeBatch.threshold ? "selected" : ""}>${n}</option>`).join("")}
              </select>
              <span>次達標</span>
            </label>
          </div>

          <div title="勾選後，當庫內單字移入熟練庫時，系統會自動從 GEPT 全系統題庫隨機補進新字以維持設定字數；取消勾選則純保留您手動挑選的範圍" class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white border border-[#D8E0EB]">
            <label class="flex items-center gap-2 font-bold text-indigoInk cursor-pointer">
              <input type="checkbox" id="wm-custom-autorefill" ${activeBatch.autoRefill ? "checked" : ""} class="w-4 h-4 accent-cinnabar" />
              <span>自動從全系統題庫補滿</span>
            </label>
            <div class="flex items-center gap-1.5 ${activeBatch.autoRefill ? "" : "opacity-45 pointer-events-none"}">
              <span class="text-mutedText font-bold">維持</span>
              <select id="wm-custom-fillsize" class="bg-paper border border-[#CFD9E7] rounded-lg px-2 py-1 font-black text-indigoInk cursor-pointer">
                ${fillSizeOpts.map((n) => `<option value="${n}" ${n === activeBatch.fillSize ? "selected" : ""}>${n}</option>`).join("")}
              </select>
              <span class="text-mutedText font-bold">字</span>
            </div>
          </div>
        </div>

        <!-- 兩種加入單字方式：單字搜尋 ＋ 智慧批次貼上 -->
        <div class="space-y-2.5">
          <div class="flex flex-col sm:flex-row gap-2">
            <div class="relative flex-1">
              <i class="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-mutedText text-xs"></i>
              <input
                type="text"
                id="wm-custom-add-input"
                value="${escapeHtml(panelUI.customAddSearch)}"
                placeholder="搜尋英文單字或中文，一鍵加入「${escapeHtml(activeBatch.name)}」..."
                class="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white border border-[#CFD9E7] text-xs sm:text-sm text-inkText focus:outline-none focus:border-indigoInk"
              />
            </div>
            <button type="button" id="wm-toggle-bulk-btn" title="開啟或收合批次貼上視窗，一次貼上多筆單字進行預覽與匯入" class="px-4 py-2.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black shrink-0 cursor-pointer">
              <i class="fa-solid fa-paste mr-1"></i>${panelUI.bulkOpen ? "收合批次貼上" : "批次貼上單字匯入"}
            </button>
          </div>

          ${cleanedQ ? `
            <div class="p-3 rounded-xl bg-white border border-indigo-200 space-y-2 max-h-72 overflow-y-auto">
              ${addMatches.length === 0 && !canManualCreate ? `<div class="text-xs text-mutedText text-center py-3">找不到符合「${escapeHtml(cleanedQ)}」的單字</div>` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  ${addMatches.map((w) => {
                    const word = getWordText(w);
                    const zh = getWordZh(w);
                    const pos = getWordPos(w);
                    const isExt = Boolean(w.isExternal || isExternalIdKey(w._idKey));
                    const isStemHit = stemCandidates.has(word.toLowerCase());
                    const alreadyIn = batchIdSet.has(w._idKey);
                    return `
                      <div class="flex items-center justify-between gap-2 p-2 rounded-lg bg-paper/50 hover:bg-paperDark/50 border border-[#E2E8F0] min-w-0">
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1 flex-wrap">
                            <span class="font-black text-sm text-indigoInk">${escapeHtml(word)}</span>
                            ${isStemHit ? `<span class="px-1 py-0.2 rounded bg-sky-100 text-sky-900 text-[9px] font-black">原形</span>` : ""}
                            ${isExt ? `<span class="px-1 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-black">擴充</span>` : ""}
                            ${pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(pos)}</span>` : ""}
                          </div>
                          <div class="text-xs text-mutedText truncate">${escapeHtml(zh)}</div>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          ${renderSpeakBtnHtml(word, { size: "xs" })}
                          <button type="button" data-add-word-id="${escapeHtml(w._idKey)}" data-add-word-text="${escapeHtml(word)}" data-add-word-zh="${escapeHtml(zh)}" data-add-word-pos="${escapeHtml(pos)}" data-add-word-ext="${isExt ? "1" : "0"}" ${alreadyIn ? "disabled" : ""} class="wm-add-word-btn px-2 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                            alreadyIn
                              ? "bg-stone-100 text-mutedText cursor-default"
                              : "bg-jade hover:bg-emerald-700 text-white"
                          }">
                            ${alreadyIn ? "已加" : "+ 加入"}
                          </button>
                        </div>
                      </div>
                    `;
                  }).join("")}
                </div>
              `}
              ${canManualCreate ? `
                <form id="wm-manual-add-form" class="mt-2 pt-2 border-t border-dashed border-amber-300 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-amber-50/60 p-2.5 rounded-lg">
                  <span class="text-xs font-black text-indigoInk shrink-0">自行加入「${escapeHtml(cleanedQ)}」：</span>
                  <input type="text" id="wm-manual-zh-input" required maxlength="60" placeholder="請輸入中文翻譯（例如：n. 範例；測試）" class="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-xs text-inkText focus:outline-none focus:border-indigoInk" />
                  <button type="submit" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black shrink-0 cursor-pointer">+ 手動加入</button>
                </form>
              ` : ""}
            </div>
          ` : ""}

          ${panelUI.bulkOpen ? `
            <div class="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-3">
              <div class="text-xs font-black text-indigoInk">
                <i class="fa-solid fa-wand-magic-sparkles text-cinnabar mr-1"></i>智慧批次貼上（先比對預覽、增刪確認後再匯入；自動去除句點並將動詞三態對應回原形）
              </div>
              <textarea
                id="wm-bulk-textarea"
                rows="3"
                placeholder="例如：support., studied, went, apple, ephemeral 朝生暮死的..."
                class="w-full p-3 rounded-xl bg-white border border-indigo-200 text-xs sm:text-sm font-mono text-inkText focus:outline-none focus:border-indigoInk"
              >${escapeHtml(panelUI.bulkText)}</textarea>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] text-mutedText">支援換行／逗號／空格／編號，先比對預覽再決定要匯入哪些字</span>
                <button type="button" id="wm-bulk-preview-btn" title="先解析並比對輸入的單字（自動去除句點與對應動詞三態原形），只會產生預覽清單，不會直接寫入題庫" class="px-4 py-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black shadow-sm cursor-pointer">
                  <i class="fa-solid fa-magnifying-glass-chart mr-1"></i>1. 比對預覽清單
                </button>
              </div>
              ${panelUI.bulkPreview ? (() => {
                const pv = panelUI.bulkPreview;
                const pvCheckedCount = pv.items.filter((x) => x.checked && !x.alreadyIn).length;
                return `
                  <div class="p-3 rounded-xl bg-white border border-indigo-200 space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
                      <div class="text-xs font-black text-indigoInk">
                        預覽結果：共比對到 <span class="text-jade">${pv.items.length}</span> 字（可勾選／刪除／編輯中文）
                      </div>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" id="wm-pv-sel-all" title="勾選預覽清單中所有尚未加入題庫的單字" class="px-2.5 py-1 rounded-lg bg-paper hover:bg-paperDark border border-[#CFD9E7] text-[11px] font-bold text-indigoInk cursor-pointer">全選可匯入</button>
                        <button type="button" id="wm-pv-unsel-all" title="取消勾選預覽清單中的所有單字" class="px-2.5 py-1 rounded-lg bg-paper hover:bg-paperDark border border-[#CFD9E7] text-[11px] font-bold text-indigoInk cursor-pointer">全不選</button>
                        <button type="button" id="wm-pv-clear" title="關閉並清空目前的預覽結果" class="px-2.5 py-1 rounded-lg bg-paper hover:bg-paperDark border border-[#CFD9E7] text-[11px] font-bold text-mutedText cursor-pointer">取消預覽</button>
                        <button type="button" id="wm-bulk-confirm-btn" title="將上面有打勾的單字正式匯入目前自訂題庫" ${pvCheckedCount === 0 ? "disabled" : ""} class="px-3.5 py-1.5 rounded-lg bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                          <i class="fa-solid fa-check mr-1"></i>2. 確認匯入已勾選 (${pvCheckedCount})
                        </button>
                      </div>
                    </div>

                    ${pv.items.length > 0 ? `
                      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto pr-1">
                        ${pv.items.map((it, idx) => `
                          <div class="flex items-start gap-2 p-2 rounded-lg border text-xs min-w-0 ${
                            it.alreadyIn ? "bg-stone-50 border-stone-200 opacity-75" : it.checked ? "bg-emerald-50/40 border-emerald-300" : "bg-white border-[#D8E0EB]"
                          }">
                            <input type="checkbox" data-pv-idx="${idx}" ${it.checked ? "checked" : ""} ${it.alreadyIn ? "disabled" : ""} class="wm-pv-chk mt-1 w-4 h-4 accent-jade shrink-0 cursor-pointer" />
                            <div class="min-w-0 flex-1 space-y-1">
                              <div class="flex items-center justify-between gap-1">
                                <div class="flex items-center gap-1 flex-wrap min-w-0">
                                  <span class="font-black text-indigoInk truncate">${escapeHtml(it.word)}</span>
                                  ${it.matchedFrom && it.matchedFrom.toLowerCase() !== it.word.toLowerCase() ? `<span class="text-[10px] text-sky-800 bg-sky-100 px-1 rounded">←${escapeHtml(it.matchedFrom)}</span>` : ""}
                                  ${it.isExternal ? `<span class="text-[9px] font-black bg-amber-100 text-amber-900 px-1 rounded">擴充</span>` : `<span class="text-[9px] font-black bg-indigo-100 text-indigoInk px-1 rounded">GEPT</span>`}
                                  ${it.alreadyIn ? `<span class="text-[9px] font-bold text-mutedText">已在庫內</span>` : ""}
                                </div>
                                <button type="button" data-pv-del="${idx}" class="wm-pv-del-btn text-mutedText hover:text-cinnabar px-1 cursor-pointer" title="從預覽移除"><i class="fa-solid fa-xmark"></i></button>
                              </div>
                              ${it.isExternal && !it.alreadyIn
                                ? `<input type="text" data-pv-zh-idx="${idx}" value="${escapeHtml(it.zh)}" placeholder="中文翻譯" class="wm-pv-zh-input w-full px-2 py-0.5 rounded bg-white border border-[#CFD9E7] text-[11px] text-inkText" />`
                                : `<div class="text-[11px] text-mutedText truncate">${escapeHtml(it.zh)}</div>`
                              }
                            </div>
                          </div>
                        `).join("")}
                      </div>
                    ` : ""}

                    ${pv.unmatched.length > 0 ? `
                      <div class="pt-2 border-t border-dashed border-rose-200 space-y-1.5">
                        <div class="text-xs font-bold text-cinnabar">查無翻譯（${pv.unmatched.length} 筆，可點近似字加入預覽，或填寫中文加入）：</div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                          ${pv.unmatched.map((u, uIdx) => `
                            <div class="p-2 rounded-lg bg-rose-50/50 border border-rose-200 text-xs space-y-1">
                              <div class="flex items-center justify-between gap-1">
                                <span class="font-mono font-bold text-rose-700">${escapeHtml(u.token)}</span>
                                <div class="flex items-center gap-1 flex-wrap">
                                  ${(u.suggestions || []).map((s) => `
                                    <button type="button" data-pv-sugg-uidx="${uIdx}" data-pv-sugg-id="${escapeHtml(s._idKey)}" class="wm-pv-sugg-btn px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigoInk font-mono text-[10px] font-bold border border-indigo-200 cursor-pointer">+ ${escapeHtml(getWordText(s))}</button>
                                  `).join("")}
                                </div>
                              </div>
                              <div class="flex items-center gap-1">
                                <input type="text" data-pv-manual-zh="${uIdx}" placeholder="輸入中文翻譯..." class="flex-1 px-2 py-0.5 rounded bg-white border border-rose-200 text-[11px]" />
                                <button type="button" data-pv-manual-add="${uIdx}" class="wm-pv-manual-btn px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-black cursor-pointer">加入預覽</button>
                              </div>
                            </div>
                          `).join("")}
                        </div>
                      </div>
                    ` : ""}
                  </div>
                `;
              })() : ""}
              ${panelUI.bulkReportHtml ? `<div class="pt-1">${panelUI.bulkReportHtml}</div>` : ""}
            </div>
          ` : ""}
        </div>

        <!-- 本自訂題庫單字清單（多欄緊湊格狀 + Checkbox 批次操作） -->
        ${customWords.length === 0 ? `
          <div class="py-5 px-4 text-center bg-white rounded-2xl border border-dashed border-[#CFD9E7] space-y-1">
            <p class="text-sm font-bold text-indigoInk">「${escapeHtml(activeBatch.name)}」目前是空的</p>
            <p class="text-xs text-mutedText">請用上方搜尋框或「批次貼上單字匯入」加入段考範圍單字，或勾選「自動從全系統題庫補滿」！</p>
          </div>
        ` : (() => {
          const validIdSet = new Set(customWords.map((w) => w._idKey));
          const checkedCount = [...panelUI.selectedBatchWordIds].filter((id) => validIdSet.has(id)).length;
          const allChecked = customWords.length > 0 && checkedCount === customWords.length;
          return `
            <div class="space-y-2.5">
              <!-- 批次勾選與一次動作工具列 -->
              <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-paper border border-[#D8E0EB]">
                <div class="flex flex-wrap items-center gap-2">
                  <label title="一次全選或全不選本題庫中的所有單字" class="inline-flex items-center gap-2 text-xs font-black text-indigoInk cursor-pointer select-none">
                    <input type="checkbox" id="wm-custom-select-all" ${allChecked ? "checked" : ""} class="w-4 h-4 accent-indigoInk rounded cursor-pointer" />
                    <span>全選（已勾選 <span id="wm-custom-selected-count" class="font-mono text-cinnabar">${checkedCount}</span> / ${customWords.length} 字）</span>
                  </label>
                  <button type="button" id="wm-custom-unselect-all" title="取消勾選所有已選單字" ${checkedCount === 0 ? "disabled" : ""} class="px-2 py-1 rounded-lg text-[11px] font-bold bg-white hover:bg-paperDark text-mutedText border border-[#CFD9E7] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                    全不選
                  </button>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <button type="button" id="wm-custom-bulk-master" title="將已勾選的單字一次標記為熟練（之後測驗將不再出現）" ${checkedCount === 0 ? "disabled" : ""} class="px-2.5 py-1.5 rounded-lg text-[11px] font-black bg-emerald-50 hover:bg-emerald-100 text-jade border border-emerald-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                    <i class="fa-solid fa-check-double mr-1"></i>批次設熟練
                  </button>
                  <button type="button" id="wm-custom-bulk-unmaster" title="將已勾選的熟練單字移回未熟練狀態，重新參與出題" ${checkedCount === 0 ? "disabled" : ""} class="px-2.5 py-1.5 rounded-lg text-[11px] font-black bg-white hover:bg-paperDark text-indigoInk border border-[#CFD9E7] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                    <i class="fa-solid fa-rotate-left mr-1"></i>批次移回重考
                  </button>
                  <button type="button" id="wm-custom-bulk-remove" title="將已勾選的單字一次從這個自訂題庫中移除" ${checkedCount === 0 ? "disabled" : ""} class="px-3 py-1.5 rounded-lg text-[11px] font-black bg-cinnabar hover:bg-cinnabarHover text-white shadow-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                    <i class="fa-solid fa-trash-can mr-1"></i>移出已勾選 (${checkedCount})
                  </button>
                </div>
              </div>

              <!-- 多欄緊湊單字格 -->
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 max-h-[420px] overflow-y-auto pr-1">
                ${customWords.map((item) => {
                  const word = getWordText(item);
                  const zh = getWordZh(item);
                  const pos = getWordPos(item);
                  const st = Number(customMap[item._idKey] || 0);
                  const mastered = isInMasteredBank(st);
                  const ready = isReadyForMasteredBank(st, activeBatch.threshold);
                  const cnt = getCorrectCount(st);
                  const isChecked = panelUI.selectedBatchWordIds.has(item._idKey);
                  const isExt = Boolean(item.isExternal || isExternalIdKey(item._idKey));

                  let badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-paperDark text-mutedText">${cnt}/${activeBatch.threshold}</span>`;
                  if (mastered) badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-jade border border-emerald-300">熟練</span>`;
                  else if (ready) badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">達標</span>`;

                  return `
                    <div class="wm-batch-word-card flex items-start gap-2 p-2.5 rounded-xl border transition cursor-pointer ${
                      isChecked
                        ? "bg-rose-50/50 border-cinnabar ring-1 ring-cinnabar/30"
                        : "bg-white border-[#D8E0EB] hover:border-indigoInk/50"
                    }" data-card-word-id="${escapeHtml(item._idKey)}">
                      <input type="checkbox" data-batch-chk-id="${escapeHtml(item._idKey)}" ${isChecked ? "checked" : ""} class="wm-batch-word-chk mt-1 w-4 h-4 accent-cinnabar rounded shrink-0 cursor-pointer" />
                      <div class="min-w-0 flex-1 space-y-0.5">
                        <div class="flex items-center justify-between gap-1">
                          <div class="flex items-center gap-1 min-w-0 flex-wrap">
                            <span class="font-black text-sm text-indigoInk truncate">${escapeHtml(word)}</span>
                            ${isExt ? `<span class="px-1 py-0.2 rounded bg-amber-100 text-amber-900 text-[9px] font-black">擴充</span>` : ""}
                            ${pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(pos)}</span>` : ""}
                            ${badge}
                          </div>
                          <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
                            ${renderSpeakBtnHtml(word, { size: "xs" })}
                            ${renderWordDetailBtnHtml(item._idKey, { word, label: "", size: "xs" })}
                          </div>
                        </div>
                        <div class="text-xs text-mutedText truncate">${escapeHtml(zh)}</div>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          `;
        })()}
      </div>
    </div>
  `;
}

function buildSystemReservoirHtml(cfg, words, sysMap, summary, thresholdOpts) {
  const q = panelUI.sysSearch.trim().toLowerCase();
  const filtered = words.filter((item) => {
    const st = Number(sysMap[item._idKey] || 0);
    if (panelUI.sysFilterTab === "basic" && !isUltraBasicWord(item)) return false;
    if (panelUI.sysFilterTab === "ready" && !isReadyForMasteredBank(st, cfg.systemThreshold)) return false;
    if (panelUI.sysFilterTab === "mastered" && !isInMasteredBank(st)) return false;
    if (!q) return true;
    return getWordText(item).toLowerCase().includes(q) || getWordZh(item).toLowerCase().includes(q);
  });

  const slice = filtered.slice(0, panelUI.sysLimit);
  const basicRemaining = panelUI.sysFilterTab === "basic"
    ? filtered.filter((w) => !isInMasteredBank(sysMap[w._idKey])).length
    : 0;

  return `
    <div class="space-y-4">
      <!-- 大水庫頂部設定列 -->
      <div class="p-4 rounded-2xl bg-paper border border-[#CFD9E7] flex flex-wrap items-center justify-between gap-3">
        <div class="space-y-1">
          <div class="font-serif font-black text-base text-indigoInk">📚 ${SYSTEM_LIBRARY_NAME}</div>
          <div class="text-xs text-mutedText font-bold">
            總字數 <strong class="text-indigoInk">${summary.total}</strong> 字 · 已納入熟練庫 <strong class="text-jade">${summary.masteredBankCount}</strong> 字 · 尚可出題 <strong class="text-cinnabar">${summary.remaining}</strong> 字
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <label title="設定全系統題庫每個單字需累計答對幾次才達熟練標準" class="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-[#CFD9E7] font-bold text-indigoInk">
            <span>門檻</span>
            <select id="wm-sys-threshold" class="bg-paper border border-[#CFD9E7] rounded-lg px-2 py-0.5 font-black text-cinnabar cursor-pointer">
              ${thresholdOpts.map((n) => `<option value="${n}" ${n === cfg.systemThreshold ? "selected" : ""}>${n}</option>`).join("")}
            </select>
            <span>次</span>
          </label>
          ${summary.readyCount > 0 ? `
            <button type="button" id="wm-sys-commit-ready" title="將已達熟練門檻的單字一次納入熟練庫（測驗時不再出現）" class="px-3 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white font-black cursor-pointer">
              納入 ${summary.readyCount} 個達標字
            </button>
          ` : ""}
          <button type="button" id="wm-print-sys-btn" title="列印目前篩選條件下的 GEPT 單字清單（A4 格式）" class="px-3 py-1.5 rounded-xl bg-white hover:bg-paperDark text-indigoInk font-bold border border-[#CFD9E7] cursor-pointer">
            <i class="fa-solid fa-print mr-1"></i>印篩選清單
          </button>
          <button type="button" id="wm-reset-sys-btn" title="將全系統題庫的熟練次數與熟練庫全部歸零重考（不影響自訂題庫）" class="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold border border-amber-200 cursor-pointer">
            <i class="fa-solid fa-rotate-left mr-1"></i>重置全系統題庫
          </button>
        </div>
      </div>

      <!-- 篩選頁籤與搜尋 -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="flex flex-wrap gap-1.5">
          ${[
            { id: "all", label: `全部 (${words.length})` },
            { id: "basic", label: "超基礎／縮寫 (A, A.M.)" },
            { id: "ready", label: `已達門檻 (${summary.readyCount})` },
            { id: "mastered", label: `已熟練庫 (${summary.masteredBankCount})` }
          ].map((t) => `
            <button type="button" data-sys-tab="${t.id}" class="wm-sys-tab px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer ${
              panelUI.sysFilterTab === t.id
                ? "bg-indigoInk text-white border-indigoInk"
                : "bg-paper hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
            }">${t.label}</button>
          `).join("")}
        </div>

        <div class="flex items-center gap-2">
          ${panelUI.sysFilterTab === "basic" && basicRemaining > 0 ? `
            <button type="button" id="wm-batch-exclude-basic" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black shrink-0 cursor-pointer">
              一鍵設熟練 (${basicRemaining})
            </button>
          ` : ""}
          <input
            type="text"
            id="wm-sys-search"
            value="${escapeHtml(panelUI.sysSearch)}"
            placeholder="搜尋英文或中文..."
            class="w-full sm:w-52 px-3 py-1.5 rounded-xl bg-white border border-[#CFD9E7] text-xs text-inkText focus:outline-none focus:border-indigoInk"
          />
        </div>
      </div>

      <!-- 大水庫單字列表（多欄緊湊格狀） -->
      <div class="max-h-[420px] overflow-y-auto pr-1">
        ${slice.length === 0 ? `<div class="py-6 text-center text-xs text-mutedText">找不到符合條件的單字</div>` : `
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            ${slice.map((item) => {
              const word = getWordText(item);
              const zh = getWordZh(item);
              const pos = getWordPos(item);
              const st = Number(sysMap[item._idKey] || 0);
              const mastered = isInMasteredBank(st);
              const ready = isReadyForMasteredBank(st, cfg.systemThreshold);
              const cnt = getCorrectCount(st);

              let badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-paperDark text-mutedText">${cnt}/${cfg.systemThreshold}</span>`;
              if (mastered) badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-jade border border-emerald-300">熟練</span>`;
              else if (ready) badge = `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">達標</span>`;

              return `
                <div class="flex flex-col justify-between gap-1.5 p-2.5 rounded-xl bg-white border border-[#D8E0EB] min-w-0">
                  <div class="flex items-start justify-between gap-1.5">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1 flex-wrap">
                        <span class="font-black text-sm text-indigoInk">${escapeHtml(word)}</span>
                        ${pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(pos)}</span>` : ""}
                        ${badge}
                      </div>
                      <div class="text-xs text-mutedText truncate mt-0.5">${escapeHtml(zh)}</div>
                    </div>
                  </div>
                  <div class="flex items-center justify-end gap-1 pt-1 border-t border-[#F1F5F9]">
                    ${renderSpeakBtnHtml(word, { size: "xs" })}
                    ${renderWordDetailBtnHtml(item._idKey, { word, label: "詳解", size: "xs" })}
                    <button type="button" data-sys-master-id="${escapeHtml(item._idKey)}" data-is-mastered="${mastered ? "1" : "0"}" class="wm-sys-master-btn px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      mastered ? "bg-emerald-50 text-jade border-emerald-300" : "bg-paperDark hover:bg-amber-50 text-indigoInk border-[#CFD9E7]"
                    }">
                      ${mastered ? "重考" : "熟練"}
                    </button>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        `}
      </div>

      ${filtered.length > slice.length ? `
        <button type="button" id="wm-sys-load-more" class="w-full py-2.5 rounded-xl bg-paperDark hover:bg-stone-200 text-xs font-black text-indigoInk border border-[#CFD9E7] cursor-pointer">
          載入更多單字（尚有 ${filtered.length - slice.length} 字）
        </button>
      ` : ""}
    </div>
  `;
}

export function bindWordMasterySection(container, state, ctx) {
  if (!container) return;

  const rerender = () => {
    renderWordMasterySection(container, state);
    bindWordMasterySection(container, state, ctx);
  };

  // 確保單字庫已載入
  if (panelUI.words.length === 0 && !panelUI.isLoadingWords) {
    panelUI.isLoadingWords = true;
    const limits = window.AccessGate?.getAccessLimits?.();
    loadSharedWordBank(ctx.db, { trialOnly: Boolean(limits?.isTrial), limit: limits?.wordLimit || 50 })
      .then(async (list) => {
        panelUI.words = list || [];
        panelUI.isLoadingWords = false;
        // 首次載入時順手整理自動補滿的小水庫
        const reconciled = reconcileCustomLibraries(panelUI.words, state.wordMasteryByLibrary, state.wordMasteryConfig);
        state.wordMasteryConfig = await saveMasteryConfig(state.licenseKey, ctx.db, reconciled);
        rerender();
      })
      .catch(() => {
        panelUI.isLoadingWords = false;
        rerender();
      });
  }

  const persistConfig = async (nextCfg, shouldReconcile = false) => {
    const finalCfg = shouldReconcile
      ? reconcileCustomLibraries(getVisibleBank(panelUI.words), state.wordMasteryByLibrary, nextCfg)
      : nextCfg;
    state.wordMasteryConfig = await saveMasteryConfig(state.licenseKey, ctx.db, finalCfg);
    state.masteryThreshold = state.wordMasteryConfig.systemThreshold;
    rerender();
  };

  container.querySelector("#wm-mode-custom")?.addEventListener("click", () => {
    panelUI.mode = "custom";
    window.SoundFX?.playTap?.();
    rerender();
  });
  container.querySelector("#wm-mode-system")?.addEventListener("click", () => {
    panelUI.mode = "system";
    window.SoundFX?.playTap?.();
    rerender();
  });
  container.querySelector("#wm-open-wrongbook-btn")?.addEventListener("click", () => {
    window.SoundFX?.playTap?.();
    ctx.openWrongBook?.();
  });

  // ==================== 小水庫互動綁定 ====================
  container.querySelectorAll(".wm-batch-tab").forEach((btn) => {
    btn.onclick = async () => {
      const batchId = btn.getAttribute("data-select-batch");
      if (!batchId) return;
      panelUI.bulkReportHtml = "";
      panelUI.bulkPreview = null;
      panelUI.selectedBatchWordIds.clear();
      window.SoundFX?.playTap?.();
      await persistConfig({ ...state.wordMasteryConfig, activeBatchId: batchId });
    };
  });

  const createBtn = container.querySelector("#wm-create-batch-btn");
  if (createBtn) {
    createBtn.onclick = async () => {
      const name = window.prompt("請輸入新自訂題庫名稱（例如：第一次段考、易錯動詞）：", "");
      if (name === null) return;
      const res = createBatchGroup(state.wordMasteryConfig, { name: name.trim(), autoRefill: false });
      if (!res.ok) {
        window.showToast?.(`最多只能建立 ${MAX_BATCH_GROUPS} 組自訂題庫`, "warn");
        return;
      }
      state.wordMasteryByLibrary[res.batch.id] = {};
      await persistConfig(res.config);
      window.showToast?.(`已新增自訂題庫「${res.batch.name}」`, "success");
    };
  }

  const renameBtn = container.querySelector("#wm-rename-batch-btn");
  if (renameBtn) {
    renameBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const nextName = window.prompt("請輸入新的自訂題庫名稱：", active.name);
      if (!nextName || !nextName.trim()) return;
      const res = renameBatchGroup(state.wordMasteryConfig, active.id, nextName.trim());
      if (res.ok) {
        await persistConfig(res.config);
        window.showToast?.(`已更名為「${nextName.trim()}」`, "success");
      }
    };
  }

  const deleteBtn = container.querySelector("#wm-delete-batch-btn");
  if (deleteBtn) {
    deleteBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      if (!window.confirm(`確定要刪除自訂題庫「${active.name}」與該庫獨立熟練進度嗎？（不會影響全系統題庫）`)) return;
      const res = deleteBatchGroup(state.wordMasteryConfig, active.id);
      if (!res.ok) {
        window.showToast?.("預設自訂題庫受保護無法刪除", "warn");
        return;
      }
      await clearDeletedLibraryMastery(state.licenseKey, ctx.db, state.wordMasteryByLibrary, active.id);
      await persistConfig(res.config);
      window.showToast?.(`已刪除自訂題庫「${active.name}」`, "info");
    };
  }

  const customThSel = container.querySelector("#wm-custom-threshold");
  if (customThSel) {
    customThSel.onchange = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const next = setLibraryThreshold(state.wordMasteryConfig, active.id, Number(customThSel.value));
      await persistConfig(next);
      window.showToast?.(`已更新「${active.name}」熟練門檻為 ${customThSel.value} 次`, "success");
    };
  }

  const autoRefillCb = container.querySelector("#wm-custom-autorefill");
  if (autoRefillCb) {
    autoRefillCb.onchange = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const next = setBatchGroupFillConfig(state.wordMasteryConfig, active.id, { autoRefill: autoRefillCb.checked });
      await persistConfig(next, true);
      window.showToast?.(autoRefillCb.checked ? "已開啟自動從全系統題庫補滿" : "已切為純手動範圍模式", "info");
    };
  }

  const fillSizeSel = container.querySelector("#wm-custom-fillsize");
  if (fillSizeSel) {
    fillSizeSel.onchange = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const next = setBatchGroupFillConfig(state.wordMasteryConfig, active.id, { fillSize: Number(fillSizeSel.value) });
      await persistConfig(next, true);
    };
  }

  // 預載擴充英漢詞典（按需載入，不阻塞初次渲染）
  if (!panelUI.extDictReady) {
    loadExternalDict().then(() => {
      if (!panelUI.extDictReady) {
        panelUI.extDictReady = true;
        if (panelUI.customAddSearch.trim()) rerender();
      }
    });
  }

  const addSearchInput = container.querySelector("#wm-custom-add-input");
  if (addSearchInput) {
    addSearchInput.oninput = (e) => {
      const pos = e.target.selectionStart;
      panelUI.customAddSearch = e.target.value;
      rerender();
      const el = container.querySelector("#wm-custom-add-input");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    };
  }

  container.querySelectorAll(".wm-add-word-btn").forEach((btn) => {
    btn.onclick = async () => {
      const idKey = btn.getAttribute("data-add-word-id");
      const wordText = btn.getAttribute("data-add-word-text") || "";
      const wordZh = btn.getAttribute("data-add-word-zh") || "";
      const wordPos = btn.getAttribute("data-add-word-pos") || "";
      const isExt = btn.getAttribute("data-add-word-ext") === "1" || isExternalIdKey(idKey);

      const active = getActiveBatch(state.wordMasteryConfig);
      let nextCfg = state.wordMasteryConfig;
      if (isExt && wordText) {
        nextCfg = upsertCustomWordsToConfig(nextCfg, [{
          _idKey: idKey,
          word: wordText,
          zh: wordZh,
          pos: wordPos,
          isExternal: true
        }]);
      }
      const bank = getCombinedWordBank(getVisibleBank(panelUI.words), nextCfg);
      const res = addWordToActiveBatch(bank, state.wordMasteryByLibrary, nextCfg, idKey, active.id);
      if (!res.added) {
        if (res.reason === "BATCH_FULL") window.showToast?.(`本自訂題庫已達上限 ${MAX_ITEMS_PER_BATCH} 字`, "warn");
        return;
      }
      window.SoundFX?.playTap?.();
      await persistConfig(res.config);
    };
  });

  const manualAddForm = container.querySelector("#wm-manual-add-form");
  if (manualAddForm) {
    manualAddForm.onsubmit = async (e) => {
      e.preventDefault();
      const rawWord = cleanWordToken(panelUI.customAddSearch);
      const rawZh = (container.querySelector("#wm-manual-zh-input")?.value || "").trim();
      if (!rawWord || !rawZh) return;
      const extItem = {
        _idKey: makeExternalIdKey(rawWord),
        word: rawWord,
        zh: rawZh,
        pos: "",
        isExternal: true
      };
      const active = getActiveBatch(state.wordMasteryConfig);
      const nextCfg = upsertCustomWordsToConfig(state.wordMasteryConfig, [extItem]);
      const bank = getCombinedWordBank(getVisibleBank(panelUI.words), nextCfg);
      const res = addWordToActiveBatch(bank, state.wordMasteryByLibrary, nextCfg, extItem._idKey, active.id);
      if (!res.added) {
        if (res.reason === "BATCH_FULL") window.showToast?.(`本自訂題庫已達上限 ${MAX_ITEMS_PER_BATCH} 字`, "warn");
        else if (res.reason === "ALREADY_IN_BATCH") window.showToast?.(`「${rawWord}」已在題庫中`, "info");
        return;
      }
      window.SoundFX?.playCoin?.();
      panelUI.customAddSearch = "";
      await persistConfig(res.config);
    };
  }

  const toggleBulkBtn = container.querySelector("#wm-toggle-bulk-btn");
  if (toggleBulkBtn) {
    toggleBulkBtn.onclick = () => {
      panelUI.bulkOpen = !panelUI.bulkOpen;
      rerender();
    };
  }

  const bulkTa = container.querySelector("#wm-bulk-textarea");
  if (bulkTa) {
    bulkTa.oninput = (e) => { panelUI.bulkText = e.target.value; };
  }

  const bulkPreviewBtn = container.querySelector("#wm-bulk-preview-btn");
  if (bulkPreviewBtn) {
    bulkPreviewBtn.onclick = async () => {
      const visibleWords = getVisibleBank(panelUI.words);
      const active = getActiveBatch(state.wordMasteryConfig);
      const activeIdSet = new Set(active.ids || []);

      // 預先解析可能附帶中文的行（例如 "ephemeral 朝生暮死的" 或 "ephemeral - 短暫的"）
      const inlineZhMap = new Map();
      const cleanedLines = [];
      String(panelUI.bulkText || "").split(/\r?\n/).forEach((ln) => {
        const t = ln.trim();
        if (!t) return;
        const m = t.match(/^([a-zA-Z][a-zA-Z.\-']{1,30})[\s\-:：\t]+([^\x00-\x7F].*)$/);
        if (m) {
          const cw = cleanWordToken(m[1]).toLowerCase() || m[1].toLowerCase();
          inlineZhMap.set(cw, m[2].trim());
          cleanedLines.push(cw);
        } else {
          cleanedLines.push(t);
        }
      });

      const { matchedItems, unmatchedEntries } = parseBulkWordText(visibleWords, cleanedLines.join("\n"));
      const seenKeys = new Set();
      const previewItems = [];

      matchedItems.forEach((it) => {
        if (seenKeys.has(it._idKey)) return;
        seenKeys.add(it._idKey);
        const alreadyIn = activeIdSet.has(it._idKey);
        previewItems.push({
          _idKey: it._idKey,
          word: getWordText(it),
          zh: getWordZh(it),
          pos: getWordPos(it),
          isExternal: false,
          matchedFrom: it._matchedFrom || "",
          alreadyIn,
          checked: !alreadyIn
        });
      });

      const stillUnmatched = [];
      if (unmatchedEntries.length > 0) {
        await loadExternalDict();
        for (const entry of unmatchedEntries) {
          const tok = cleanWordToken(entry.token) || entry.token;
          const lower = tok.toLowerCase();
          const dictHit = await lookupExternalWordAsync(lower);
          const customZh = inlineZhMap.get(lower);
          if (dictHit) {
            if (seenKeys.has(dictHit._idKey)) continue;
            seenKeys.add(dictHit._idKey);
            const alreadyIn = activeIdSet.has(dictHit._idKey);
            previewItems.push({
              _idKey: dictHit._idKey,
              word: dictHit.word,
              zh: customZh || dictHit.zh,
              pos: dictHit.pos || "",
              isExternal: true,
              matchedFrom: dictHit.matchedFrom || (lower !== dictHit.word.toLowerCase() ? tok : ""),
              alreadyIn,
              checked: !alreadyIn
            });
          } else if (customZh) {
            const idKey = makeExternalIdKey(tok);
            if (seenKeys.has(idKey)) continue;
            seenKeys.add(idKey);
            const alreadyIn = activeIdSet.has(idKey);
            previewItems.push({
              _idKey: idKey,
              word: tok,
              zh: customZh,
              pos: "",
              isExternal: true,
              matchedFrom: "",
              alreadyIn,
              checked: !alreadyIn
            });
          } else {
            stillUnmatched.push({ token: tok, suggestions: entry.suggestions || [] });
          }
        }
      }

      panelUI.bulkReportHtml = "";
      panelUI.bulkPreview = { items: previewItems, unmatched: stillUnmatched };
      window.SoundFX?.playTap?.();
      rerender();
    };
  }

  // 批次預覽區互動（勾選、編輯中文、刪除、近似字／手動加入預覽、確認匯入）
  container.querySelectorAll(".wm-pv-chk").forEach((chk) => {
    chk.onchange = () => {
      const idx = Number(chk.getAttribute("data-pv-idx"));
      if (panelUI.bulkPreview?.items?.[idx]) {
        panelUI.bulkPreview.items[idx].checked = chk.checked;
        const cnt = panelUI.bulkPreview.items.filter((x) => x.checked && !x.alreadyIn).length;
        const btn = container.querySelector("#wm-bulk-confirm-btn");
        if (btn) {
          btn.disabled = cnt === 0;
          btn.innerHTML = `<i class="fa-solid fa-check mr-1"></i>2. 確認匯入已勾選 (${cnt})`;
        }
      }
    };
  });

  container.querySelectorAll(".wm-pv-zh-input").forEach((inp) => {
    inp.oninput = () => {
      const idx = Number(inp.getAttribute("data-pv-zh-idx"));
      if (panelUI.bulkPreview?.items?.[idx]) {
        panelUI.bulkPreview.items[idx].zh = inp.value;
      }
    };
  });

  container.querySelectorAll(".wm-pv-del-btn").forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.getAttribute("data-pv-del"));
      if (panelUI.bulkPreview?.items) {
        panelUI.bulkPreview.items.splice(idx, 1);
        rerender();
      }
    };
  });

  container.querySelectorAll(".wm-pv-sugg-btn").forEach((btn) => {
    btn.onclick = () => {
      const uIdx = Number(btn.getAttribute("data-pv-sugg-uidx"));
      const idKey = btn.getAttribute("data-pv-sugg-id");
      const active = getActiveBatch(state.wordMasteryConfig);
      const activeIdSet = new Set(active.ids || []);
      const visibleWords = getVisibleBank(panelUI.words);
      const item = visibleWords.find((w) => w._idKey === idKey);
      if (item && panelUI.bulkPreview) {
        if (!panelUI.bulkPreview.items.some((x) => x._idKey === item._idKey)) {
          const alreadyIn = activeIdSet.has(item._idKey);
          panelUI.bulkPreview.items.push({
            _idKey: item._idKey,
            word: getWordText(item),
            zh: getWordZh(item),
            pos: getWordPos(item),
            isExternal: false,
            matchedFrom: "",
            alreadyIn,
            checked: !alreadyIn
          });
        }
        panelUI.bulkPreview.unmatched.splice(uIdx, 1);
        rerender();
      }
    };
  });

  container.querySelectorAll(".wm-pv-manual-btn").forEach((btn) => {
    btn.onclick = () => {
      const uIdx = Number(btn.getAttribute("data-pv-manual-add"));
      const zhInp = container.querySelector(`[data-pv-manual-zh="${uIdx}"]`);
      const rawZh = (zhInp?.value || "").trim();
      if (!rawZh) {
        window.showToast?.("請先輸入中文翻譯再加入預覽！", "warn");
        return;
      }
      const entry = panelUI.bulkPreview?.unmatched?.[uIdx];
      if (!entry) return;
      const tok = cleanWordToken(entry.token) || entry.token;
      const idKey = makeExternalIdKey(tok);
      const active = getActiveBatch(state.wordMasteryConfig);
      const alreadyIn = (active.ids || []).includes(idKey);
      if (!panelUI.bulkPreview.items.some((x) => x._idKey === idKey)) {
        panelUI.bulkPreview.items.push({
          _idKey: idKey,
          word: tok,
          zh: rawZh,
          pos: "",
          isExternal: true,
          matchedFrom: "",
          alreadyIn,
          checked: !alreadyIn
        });
      }
      panelUI.bulkPreview.unmatched.splice(uIdx, 1);
      rerender();
    };
  });

  container.querySelector("#wm-pv-sel-all")?.addEventListener("click", () => {
    if (!panelUI.bulkPreview) return;
    panelUI.bulkPreview.items.forEach((x) => { if (!x.alreadyIn) x.checked = true; });
    rerender();
  });

  container.querySelector("#wm-pv-unsel-all")?.addEventListener("click", () => {
    if (!panelUI.bulkPreview) return;
    panelUI.bulkPreview.items.forEach((x) => { x.checked = false; });
    rerender();
  });

  container.querySelector("#wm-pv-clear")?.addEventListener("click", () => {
    panelUI.bulkPreview = null;
    rerender();
  });

  const bulkConfirmBtn = container.querySelector("#wm-bulk-confirm-btn");
  if (bulkConfirmBtn) {
    bulkConfirmBtn.onclick = async () => {
      if (!panelUI.bulkPreview) return;
      const chosen = panelUI.bulkPreview.items.filter((x) => x.checked && !x.alreadyIn);
      if (chosen.length === 0) return;

      const visibleWords = getVisibleBank(panelUI.words);
      const active = getActiveBatch(state.wordMasteryConfig);
      const extItems = chosen.filter((x) => x.isExternal).map((x) => ({
        _idKey: x._idKey,
        word: x.word,
        zh: String(x.zh || "").trim(),
        pos: x.pos || "",
        isExternal: true
      }));

      const nextCfg = upsertCustomWordsToConfig(state.wordMasteryConfig, extItems);
      const bank = getCombinedWordBank(visibleWords, nextCfg);
      const res = addWordsBulkToActiveBatch(
        bank,
        state.wordMasteryByLibrary,
        nextCfg,
        chosen.map((x) => x._idKey),
        active.id
      );

      const geptAdded = res.addedIds.filter((id) => !isExternalIdKey(id)).length;
      const extAdded = res.addedIds.length - geptAdded;
      panelUI.bulkReportHtml = `
        <div class="p-3 rounded-xl bg-white border border-emerald-300 text-xs font-black text-jade">
          ✓ 已確認匯入 ${res.addedCount} 字至「${escapeHtml(active.name)}」` +
          (geptAdded > 0 && extAdded > 0 ? `（GEPT ${geptAdded} 字 ＋ 擴充對照 ${extAdded} 字）` : extAdded > 0 ? `（擴充對照 ${extAdded} 字）` : "") +
          (res.skippedFullIds.length ? `｜超過上限未加入 ${res.skippedFullIds.length} 字` : "") +
        `</div>`;
      panelUI.bulkPreview = null;
      if (res.addedCount > 0) {
        panelUI.bulkText = "";
        window.SoundFX?.playCoin?.();
        await persistConfig(res.config);
      } else {
        rerender();
      }
    };
  }

  // 多欄自訂題庫 Checkbox 勾選與批次動作
  const refreshBulkToolbarUI = () => {
    const active = getActiveBatch(state.wordMasteryConfig);
    const activeSet = new Set(active.ids || []);
    const validSelected = [...panelUI.selectedBatchWordIds].filter((id) => activeSet.has(id));
    const count = validSelected.length;
    const total = active.ids?.length || 0;

    const countEl = container.querySelector("#wm-custom-selected-count");
    if (countEl) countEl.textContent = String(count);

    const selAllEl = container.querySelector("#wm-custom-select-all");
    if (selAllEl) selAllEl.checked = total > 0 && count === total;

    const rmBtn = container.querySelector("#wm-custom-bulk-remove");
    if (rmBtn) {
      rmBtn.disabled = count === 0;
      rmBtn.innerHTML = `<i class="fa-solid fa-trash-can mr-1"></i>移出已勾選 (${count})`;
    }
    const mBtn = container.querySelector("#wm-custom-bulk-master");
    if (mBtn) mBtn.disabled = count === 0;
    const uBtn = container.querySelector("#wm-custom-bulk-unmaster");
    if (uBtn) uBtn.disabled = count === 0;
    const unselBtn = container.querySelector("#wm-custom-unselect-all");
    if (unselBtn) unselBtn.disabled = count === 0;
  };

  container.querySelectorAll(".wm-batch-word-chk").forEach((chk) => {
    chk.onchange = () => {
      const idKey = chk.getAttribute("data-batch-chk-id");
      if (!idKey) return;
      if (chk.checked) panelUI.selectedBatchWordIds.add(idKey);
      else panelUI.selectedBatchWordIds.delete(idKey);
      const card = chk.closest(".wm-batch-word-card");
      if (card) {
        card.classList.toggle("bg-rose-50/50", chk.checked);
        card.classList.toggle("border-cinnabar", chk.checked);
        card.classList.toggle("ring-1", chk.checked);
        card.classList.toggle("ring-cinnabar/30", chk.checked);
        card.classList.toggle("bg-white", !chk.checked);
        card.classList.toggle("border-[#D8E0EB]", !chk.checked);
      }
      refreshBulkToolbarUI();
    };
  });

  container.querySelectorAll(".wm-batch-word-card").forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest?.("input, button, a")) return;
      const chk = card.querySelector(".wm-batch-word-chk");
      if (!chk) return;
      chk.checked = !chk.checked;
      chk.dispatchEvent(new Event("change"));
    };
  });

  const selectAllChk = container.querySelector("#wm-custom-select-all");
  if (selectAllChk) {
    selectAllChk.onchange = () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const checked = selectAllChk.checked;
      if (checked) {
        (active.ids || []).forEach((id) => panelUI.selectedBatchWordIds.add(id));
      } else {
        panelUI.selectedBatchWordIds.clear();
      }
      container.querySelectorAll(".wm-batch-word-chk").forEach((chk) => {
        chk.checked = checked;
        const card = chk.closest(".wm-batch-word-card");
        if (card) {
          card.classList.toggle("bg-rose-50/50", checked);
          card.classList.toggle("border-cinnabar", checked);
          card.classList.toggle("ring-1", checked);
          card.classList.toggle("ring-cinnabar/30", checked);
          card.classList.toggle("bg-white", !checked);
          card.classList.toggle("border-[#D8E0EB]", !checked);
        }
      });
      refreshBulkToolbarUI();
    };
  }

  const unselectAllBtn = container.querySelector("#wm-custom-unselect-all");
  if (unselectAllBtn) {
    unselectAllBtn.onclick = () => {
      panelUI.selectedBatchWordIds.clear();
      container.querySelectorAll(".wm-batch-word-chk").forEach((chk) => {
        chk.checked = false;
        const card = chk.closest(".wm-batch-word-card");
        if (card) {
          card.classList.remove("bg-rose-50/50", "border-cinnabar", "ring-1", "ring-cinnabar/30");
          card.classList.add("bg-white", "border-[#D8E0EB]");
        }
      });
      refreshBulkToolbarUI();
    };
  }

  const bulkRemoveBtn = container.querySelector("#wm-custom-bulk-remove");
  if (bulkRemoveBtn) {
    bulkRemoveBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const activeSet = new Set(active.ids || []);
      const ids = [...panelUI.selectedBatchWordIds].filter((id) => activeSet.has(id));
      if (ids.length === 0) return;
      const next = removeWordsFromBatch(state.wordMasteryConfig, ids, active.id);
      panelUI.selectedBatchWordIds.clear();
      window.SoundFX?.playTap?.();
      await persistConfig(next);
      window.showToast?.(`已從「${active.name}」移出 ${ids.length} 個單字`, "info");
    };
  }

  const bulkMasterBtn = container.querySelector("#wm-custom-bulk-master");
  if (bulkMasterBtn) {
    bulkMasterBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const activeSet = new Set(active.ids || []);
      const ids = [...panelUI.selectedBatchWordIds].filter((id) => activeSet.has(id));
      if (ids.length === 0) return;
      await batchSetWordsExcluded(state.licenseKey, ctx.db, ids, true, state.wordMasteryByLibrary, active.id);
      await removeWordsFromAllWrongPools(state.licenseKey, ctx.db, ids);
      panelUI.selectedBatchWordIds.clear();
      window.SoundFX?.playCoin?.();
      await persistConfig(state.wordMasteryConfig, active.autoRefill);
      window.showToast?.(`已將 ${ids.length} 個單字設為熟練`, "success");
    };
  }

  const bulkUnmasterBtn = container.querySelector("#wm-custom-bulk-unmaster");
  if (bulkUnmasterBtn) {
    bulkUnmasterBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const activeSet = new Set(active.ids || []);
      const ids = [...panelUI.selectedBatchWordIds].filter((id) => activeSet.has(id));
      if (ids.length === 0) return;
      await batchSetWordsExcluded(state.licenseKey, ctx.db, ids, false, state.wordMasteryByLibrary, active.id);
      panelUI.selectedBatchWordIds.clear();
      window.SoundFX?.playTap?.();
      await persistConfig(state.wordMasteryConfig, active.autoRefill);
      window.showToast?.(`已將 ${ids.length} 個單字移回重考`, "info");
    };
  }

  const customCommitReadyBtn = container.querySelector("#wm-custom-commit-ready");
  if (customCommitReadyBtn) {
    customCommitReadyBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const byId = new Map(getCombinedWordBank(getVisibleBank(panelUI.words), state.wordMasteryConfig).map((w) => [w._idKey, w]));
      const map = getLibraryMasteryMap(state.wordMasteryByLibrary, active.id);
      const readyWords = active.ids
        .map((id) => byId.get(id))
        .filter((w) => w && isReadyForMasteredBank(map[w._idKey], active.threshold));
      if (readyWords.length === 0) return;
      const ok = await confirmCommitMasteredModal(readyWords.map(getWordText), active.name);
      if (!ok) return;
      const ids = readyWords.map((w) => w._idKey);
      await commitWordsToMasteredBank(state.licenseKey, ctx.db, state.wordMasteryByLibrary, ids, active.id);
      await removeWordsFromAllWrongPools(state.licenseKey, ctx.db, ids);
      await persistConfig(state.wordMasteryConfig, active.autoRefill);
      window.showToast?.(`已將 ${ids.length} 個達標單字納入「${active.name}」熟練庫`, "success");
    };
  }

  const resetCustomBtn = container.querySelector("#wm-reset-custom-btn");
  if (resetCustomBtn) {
    resetCustomBtn.onclick = async () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      if (!window.confirm(`確定要重置「${active.name}」的所有熟練次數與熟練庫嗎？（全系統題庫與其他自訂題庫不受影響）`)) return;
      await resetLibraryMastery(state.licenseKey, ctx.db, state.wordMasteryByLibrary, active.id);
      window.showToast?.(`已重置「${active.name}」熟練紀錄`, "info");
      rerender();
    };
  }

  const printCustomBtn = container.querySelector("#wm-print-custom-btn");
  if (printCustomBtn) {
    printCustomBtn.onclick = () => {
      const active = getActiveBatch(state.wordMasteryConfig);
      const byId = new Map(getCombinedWordBank(getVisibleBank(panelUI.words), state.wordMasteryConfig).map((w) => [w._idKey, w]));
      const map = getLibraryMasteryMap(state.wordMasteryByLibrary, active.id);
      const list = active.ids.map((id) => byId.get(id)).filter(Boolean).map((w) => ({
        word: getWordText(w),
        pos: getWordPos(w),
        statusText: isInMasteredBank(map[w._idKey]) ? "已熟練" : `${getCorrectCount(map[w._idKey])}/${active.threshold}`
      }));
      if (list.length === 0) {
        window.showToast?.("此自訂題庫目前沒有可列印的單字", "info");
        return;
      }
      printWordListA4({
        title: `自訂題庫單字清單：${active.name}`,
        subtitle: "純英文單字與詞性檢核表（無中文釋義，適合口試與拼字聽寫）",
        userId: state.licenseKey,
        items: list
      });
    };
  }

  // ==================== 大水庫互動綁定 ====================
  const sysThSel = container.querySelector("#wm-sys-threshold");
  if (sysThSel) {
    sysThSel.onchange = async () => {
      const next = setLibraryThreshold(state.wordMasteryConfig, SYSTEM_LIBRARY_ID, Number(sysThSel.value));
      await persistConfig(next);
      window.showToast?.(`已更新全系統題庫熟練門檻為 ${sysThSel.value} 次`, "success");
    };
  }

  container.querySelectorAll(".wm-sys-tab").forEach((btn) => {
    btn.onclick = () => {
      panelUI.sysFilterTab = btn.getAttribute("data-sys-tab") || "all";
      panelUI.sysLimit = PAGE_SIZE;
      rerender();
    };
  });

  const sysSearchInput = container.querySelector("#wm-sys-search");
  if (sysSearchInput) {
    sysSearchInput.oninput = (e) => {
      const pos = e.target.selectionStart;
      panelUI.sysSearch = e.target.value;
      panelUI.sysLimit = PAGE_SIZE;
      rerender();
      const el = container.querySelector("#wm-sys-search");
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
    };
  }

  container.querySelectorAll(".wm-sys-master-btn").forEach((btn) => {
    btn.onclick = async () => {
      const idKey = btn.getAttribute("data-sys-master-id");
      const wasMastered = btn.getAttribute("data-is-mastered") === "1";
      await setWordExcluded(state.licenseKey, ctx.db, idKey, !wasMastered, state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      if (!wasMastered) await removeWordsFromAllWrongPools(state.licenseKey, ctx.db, idKey);
      rerender();
    };
  });

  const batchExcludeBasicBtn = container.querySelector("#wm-batch-exclude-basic");
  if (batchExcludeBasicBtn) {
    batchExcludeBasicBtn.onclick = async () => {
      const sysMap = getLibraryMasteryMap(state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      const targets = getVisibleBank(panelUI.words).filter((w) => isUltraBasicWord(w) && !isInMasteredBank(sysMap[w._idKey]));
      if (targets.length === 0) return;
      if (!window.confirm(`確定要將 ${targets.length} 個超基礎／縮寫字（如 A, I, A.M.）一次納入全系統題庫熟練庫嗎？`)) return;
      const ids = targets.map((w) => w._idKey);
      await batchSetWordsExcluded(state.licenseKey, ctx.db, ids, true, state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      await removeWordsFromAllWrongPools(state.licenseKey, ctx.db, ids);
      window.showToast?.(`已將 ${ids.length} 個超基礎單字納入熟練庫`, "success");
      rerender();
    };
  }

  const sysCommitReadyBtn = container.querySelector("#wm-sys-commit-ready");
  if (sysCommitReadyBtn) {
    sysCommitReadyBtn.onclick = async () => {
      const sysMap = getLibraryMasteryMap(state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      const readyWords = getVisibleBank(panelUI.words).filter((w) => isReadyForMasteredBank(sysMap[w._idKey], state.wordMasteryConfig.systemThreshold));
      if (readyWords.length === 0) return;
      const ok = await confirmCommitMasteredModal(readyWords.map(getWordText), SYSTEM_LIBRARY_NAME);
      if (!ok) return;
      const ids = readyWords.map((w) => w._idKey);
      await commitWordsToMasteredBank(state.licenseKey, ctx.db, state.wordMasteryByLibrary, ids, SYSTEM_LIBRARY_ID);
      await removeWordsFromAllWrongPools(state.licenseKey, ctx.db, ids);
      window.showToast?.(`已納入 ${ids.length} 個達標單字至全系統題庫熟練庫`, "success");
      rerender();
    };
  }

  const resetSysBtn = container.querySelector("#wm-reset-sys-btn");
  if (resetSysBtn) {
    resetSysBtn.onclick = async () => {
      if (!window.confirm("確定要重置全系統題庫的全部熟練進度嗎？（自訂題庫的獨立進度不會受影響）")) return;
      await resetLibraryMastery(state.licenseKey, ctx.db, state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      window.showToast?.("已重置全系統題庫熟練進度", "info");
      rerender();
    };
  }

  const printSysBtn = container.querySelector("#wm-print-sys-btn");
  if (printSysBtn) {
    printSysBtn.onclick = () => {
      const sysMap = getLibraryMasteryMap(state.wordMasteryByLibrary, SYSTEM_LIBRARY_ID);
      const q = panelUI.sysSearch.trim().toLowerCase();
      const filtered = getVisibleBank(panelUI.words).filter((item) => {
        const st = Number(sysMap[item._idKey] || 0);
        if (panelUI.sysFilterTab === "basic" && !isUltraBasicWord(item)) return false;
        if (panelUI.sysFilterTab === "ready" && !isReadyForMasteredBank(st, state.wordMasteryConfig.systemThreshold)) return false;
        if (panelUI.sysFilterTab === "mastered" && !isInMasteredBank(st)) return false;
        if (!q) return true;
        return getWordText(item).toLowerCase().includes(q) || getWordZh(item).toLowerCase().includes(q);
      });
      if (filtered.length === 0) {
        window.showToast?.("目前沒有符合條件的單字可列印", "info");
        return;
      }
      printWordListA4({
        title: `GEPT 全系統題庫單字清單（前 ${Math.min(filtered.length, 150)} 字）`,
        subtitle: "純英文單字與詞性檢核表",
        userId: state.licenseKey,
        items: filtered.slice(0, 150).map((w) => ({
          word: getWordText(w),
          pos: getWordPos(w),
          statusText: isInMasteredBank(sysMap[w._idKey]) ? "已熟練" : ""
        }))
      });
    };
  }

  const loadMoreBtn = container.querySelector("#wm-sys-load-more");
  if (loadMoreBtn) {
    loadMoreBtn.onclick = () => {
      panelUI.sysLimit += PAGE_SIZE;
      rerender();
    };
  }
}

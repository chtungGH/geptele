// modules/vocabulary/script.js
// 核心單字選擇題（比照成語網頁互動邏輯）：
// - 出題題庫可選「📚 全系統題庫」或「📝 自訂題庫」
// - 選項點擊後於 [A/B/C/D] 正右邊浮現「✓ 確定」鈕；答對自動下一題，答錯下方顯示詳解與「下一題 →」按鈕
// - 支援本輪語速調整（0.7x~1.3x）與本輪發音開關（預設帶入個人資料設定），朗讀顯示實際倍率 vs 慢速 0.7x
// - 移除題目旁「不再考」按鈕，改於結算彈窗顯示「本回合彙整勾選表」統一納入熟練庫

import {
  getFirebaseDb,
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  getSpeechRate,
  formatRateLabel,
  getAutoSpeakDefault,
  SLOW_SPEECH_RATE,
  renderSpeakBtnHtml,
  renderRateSelectHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { showQuizResultModal } from "../../assets/js/quizResultModal.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import { getAccessLimits, openUpgradeGate } from "../../assets/js/accessGate.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  createDefaultWordMasteryConfig,
  loadWordMasteryState,
  saveMasteryConfig,
  getLibraryMeta,
  getLibraryMasteryMap,
  listQuizLibraryOptions,
  reconcileCustomLibraries,
  buildQuizPool,
  recordWordAttempt,
  commitWordsToMasteredBank,
  getMasterySummary,
  getCorrectCount,
  isInMasteredBank,
  loadSharedWordBank,
  getWordText,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";
import {
  POOL_RECOGNITION,
  createEmptyWrongBook,
  loadWrongBook,
  recordWrongWord,
  batchApplyWrongReview,
  removeWordsFromAllWrongPools,
  getWrongPoolCount,
  getWrongPoolWords,
  showWrongReviewModal
} from "../../assets/js/wrongBook.js?v=20261212a";

const PREFS_KEY_PREFIX = "gept_vocab_prefs_v3_";

function loadVocabPrefs(uid) {
  const defaults = { dir: "zh-en", count: "10" };
  try {
    const raw = localStorage.getItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return {
      dir: ["zh-en", "en-zh"].includes(p?.dir) ? p.dir : defaults.dir,
      count: ["10", "20", "infinite", "wrong"].includes(p?.count) ? p.count : defaults.count
    };
  } catch {
    return defaults;
  }
}

function saveVocabPrefs(uid, prefs) {
  try {
    localStorage.setItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`, JSON.stringify(prefs));
  } catch {}
}

export default {
  id: "vocabulary",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const getActiveUserId = () => (store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST");
    const uid = getActiveUserId();
    const accessLimits = getAccessLimits();
    const savedPrefs = loadVocabPrefs(uid);

    let WORD_DATABASE = [];
    let MASTERY_BY_LIB = { [SYSTEM_LIBRARY_ID]: {} };
    let MASTERY_CONFIG = createDefaultWordMasteryConfig();
    let ACTIVE_LIB_ID = SYSTEM_LIBRARY_ID;
    let WRONG_BOOK = createEmptyWrongBook();

    let quizDirection = savedPrefs.dir;
    let quizCountSetting = savedPrefs.count;
    // 預設帶入個人資料／全域設定，本輪可獨立覆寫
    let sessionAutoSpeak = getAutoSpeakDefault();
    let sessionRate = getSpeechRate();

    let activeQuizPool = [];
    let quizList = [];
    let currentOptions = [];
    let selectedOptVal = null;
    let sessionReviewLog = [];
    let roundTestedItems = [];
    let currentIndex = 0;
    let score = 0;
    let wrongCount = 0;
    let lives = 3;
    let answered = false;
    let currentCorrectAnswer = "";
    let sessionSettled = false;
    let autoNextTimer = null;

    const clearAutoNext = () => {
      if (autoNextTimer) {
        clearTimeout(autoNextTimer);
        autoNextTimer = null;
      }
    };

    const persistPrefs = () => saveVocabPrefs(getActiveUserId(), { dir: quizDirection, count: quizCountSetting });

    container.innerHTML = `
      <div class="space-y-4 pb-10 animate-fade-in">
        <!-- 頂部控制列 -->
        <div class="academy-card p-4 flex flex-wrap items-center justify-between gap-3">
          <button type="button" id="vocab-back-btn" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 border border-[#CFD9E7] text-xs font-bold text-indigoInk transition cursor-pointer">
            <i class="fa-solid fa-arrow-left mr-1"></i> 返回測驗大廳
          </button>
          <div class="font-serif font-black text-base text-indigoInk" id="vocab-status-title">
            <i class="fa-solid fa-bullseye text-cinnabar mr-1.5"></i>核心單字選擇題・連線中...
          </div>
          <div class="flex items-center gap-2 text-xs font-bold">
            <span id="vocab-lives-container" class="hidden text-base tracking-widest" title="剩餘生命">❤️❤️❤️</span>
            <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-jade border border-emerald-200">✓ <span id="vocab-stat-correct">0</span></span>
            <span class="px-2.5 py-1 rounded-lg bg-rose-50 text-cinnabar border border-rose-200">✗ <span id="vocab-stat-wrong">0</span></span>
          </div>
        </div>

        <!-- 主面板 -->
        <div id="vocab-main-area" class="academy-card p-5 sm:p-7 space-y-6">
          <!-- 設定面板 -->
          <div id="vocab-config-panel" class="space-y-5">
            <div class="pb-3 border-b border-[#E9EFF6]">
              <h2 class="font-serif text-xl font-black text-indigoInk">核心單字選擇題設定</h2>
              <p class="text-xs sm:text-sm text-mutedText mt-0.5">選擇出題題庫、方向與本輪語速即可開練；答對自動前進下一題，答錯展開詳解</p>
            </div>

            <div id="vocab-trial-banner" class="hidden flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
              <span><i class="fa-solid fa-lock text-amber-600 mr-1"></i>試用版開放前 50 個初級核心單字，輸入序號可解鎖全部 2,000+ GEPT 單字庫</span>
              <button type="button" id="vocab-upgrade-btn" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black shrink-0 cursor-pointer">輸入序號</button>
            </div>

            <!-- 出題題庫選擇（全系統題庫 / 自訂題庫） -->
            <div class="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div class="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <label for="vocab-library-select" class="text-xs sm:text-sm font-black text-indigoInk shrink-0">
                    <i class="fa-solid fa-layer-group text-cinnabar mr-1"></i>出題題庫：
                  </label>
                  <select id="vocab-library-select" class="flex-1 min-w-[200px] max-w-md bg-white border border-indigo-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer focus:outline-none focus:border-indigoInk"></select>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span id="vocab-lib-info" class="font-mono text-[11px] font-bold text-indigoInk bg-white px-2.5 py-1 rounded-lg border border-indigo-200">載入中...</span>
                  <a href="#profile" class="text-xs font-black text-cinnabar hover:underline shrink-0">
                    <i class="fa-solid fa-sliders mr-0.5"></i>題庫設定
                  </a>
                </div>
              </div>
              <p id="vocab-lib-hint" class="text-[11px] text-indigoInk/80"></p>
            </div>

            <!-- 方向與題數 -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label for="vocab-dir-select" class="block text-xs font-black text-indigoInk mb-1.5">測驗方向</label>
                <select id="vocab-dir-select" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-sm font-bold text-inkText cursor-pointer focus:outline-none focus:border-indigoInk">
                  <option value="zh-en" ${quizDirection === "zh-en" ? "selected" : ""}>看中文 → 選英文單字</option>
                  <option value="en-zh" ${quizDirection === "en-zh" ? "selected" : ""}>看英文（附發音）→ 選中文解釋</option>
                </select>
              </div>
              <div>
                <label for="vocab-count-select" class="block text-xs font-black text-indigoInk mb-1.5">題數與挑戰模式</label>
                <select id="vocab-count-select" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-sm font-bold text-inkText cursor-pointer focus:outline-none focus:border-indigoInk">
                  <option value="10" ${quizCountSetting === "10" ? "selected" : ""}>10 題特訓</option>
                  <option value="20" ${quizCountSetting === "20" ? "selected" : ""}>20 題挑戰</option>
                  <option value="infinite" ${quizCountSetting === "infinite" ? "selected" : ""}>❤️ 無限題（三條命挑戰）</option>
                  <option id="vocab-count-wrong-opt" value="wrong" ${quizCountSetting === "wrong" ? "selected" : ""}>📌 認讀錯題複習（0 題）</option>
                </select>
              </div>
            </div>

            <!-- 本輪語音開關與語速調整 -->
            <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-paperDark/60 border border-[#D8E0EB] text-xs font-bold text-inkText">
              <div class="flex flex-wrap items-center gap-3">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="vocab-auto-speak" ${sessionAutoSpeak ? "checked" : ""} class="w-4 h-4 accent-cinnabar" />
                  <span><i class="fa-solid fa-volume-high text-indigoInk mr-1"></i>本輪自動發音</span>
                </label>
                ${renderRateSelectHtml("vocab-config-rate", sessionRate)}
              </div>
              <span id="vocab-pool-badge" class="px-3 py-1 rounded-full bg-white border border-[#CFD9E7] text-indigoInk font-mono">可出題：--</span>
            </div>

            <button type="button" id="vocab-start-btn" class="w-full py-3.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-base shadow transition cursor-pointer btn-storybook">
              <i class="fa-solid fa-play mr-1.5"></i>開始單字測驗
            </button>
          </div>

          <!-- 測驗進行畫面 -->
          <div id="vocab-quiz-panel" class="hidden space-y-5">
            <!-- 題號進度 ＋ 作答中即時語速／發音控制列 -->
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
              <div class="flex flex-wrap items-center gap-2">
                <span id="vocab-progress-badge" class="px-3 py-1 rounded-full bg-indigoInk text-white text-xs font-black">第 1 / 10 題</span>
                <span id="vocab-lib-tag" class="px-2.5 py-1 rounded-full bg-paperDark text-indigoInk border border-[#CFD9E7] text-[11px] font-bold">--</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="vocab-quiz-speak-toggle" class="px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer"></button>
                ${renderRateSelectHtml("vocab-quiz-rate", sessionRate)}
              </div>
            </div>

            <div id="vocab-question-content" class="space-y-4 min-h-[210px]"></div>
            <div id="vocab-feedback-box" class="hidden"></div>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#vocab-back-btn").onclick = () => {
      clearAutoNext();
      stopEnglishSpeech();
      window.location.hash = "lobby";
    };

    const statusTitle = container.querySelector("#vocab-status-title");
    const libSelect = container.querySelector("#vocab-library-select");
    const libInfoEl = container.querySelector("#vocab-lib-info");
    const libHintEl = container.querySelector("#vocab-lib-hint");
    const poolBadgeEl = container.querySelector("#vocab-pool-badge");
    const dirSelect = container.querySelector("#vocab-dir-select");
    const countSelect = container.querySelector("#vocab-count-select");
    const autoSpeakCb = container.querySelector("#vocab-auto-speak");
    const configRateSel = container.querySelector("#vocab-config-rate");
    const quizRateSel = container.querySelector("#vocab-quiz-rate");
    const quizSpeakToggleBtn = container.querySelector("#vocab-quiz-speak-toggle");

    const getCurrentLibMap = () => getLibraryMasteryMap(MASTERY_BY_LIB, ACTIVE_LIB_ID);
    const getCurrentLibMeta = () => getLibraryMeta(MASTERY_CONFIG, ACTIVE_LIB_ID);

    function syncSessionAudioControlsUI() {
      if (autoSpeakCb) autoSpeakCb.checked = sessionAutoSpeak;
      if (configRateSel) configRateSel.value = String(sessionRate);
      if (quizRateSel) quizRateSel.value = String(sessionRate);
      if (quizSpeakToggleBtn) {
        quizSpeakToggleBtn.className = sessionAutoSpeak
          ? "px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer bg-emerald-50 border-emerald-300 text-jade"
          : "px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer bg-paperDark border-[#CFD9E7] text-mutedText";
        quizSpeakToggleBtn.innerHTML = sessionAutoSpeak
          ? `<i class="fa-solid fa-volume-high mr-1"></i>本輪發音：開`
          : `<i class="fa-solid fa-volume-xmark mr-1"></i>本輪發音：關`;
      }
      // 同步更新畫面上朗讀按鈕的倍率標籤與 data-speak-rate
      container.querySelectorAll(".vocab-rate-speak-btn").forEach((btn) => {
        btn.setAttribute("data-speak-rate", String(sessionRate));
        const lbl = btn.querySelector(".rate-tag");
        if (lbl) lbl.textContent = formatRateLabel(sessionRate);
      });
    }

    syncSessionAudioControlsUI();

    configRateSel.onchange = () => {
      sessionRate = Number(configRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      speakEnglish("Ready to practice!", { rate: sessionRate, userInitiated: true });
    };
    quizRateSel.onchange = () => {
      sessionRate = Number(quizRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      // 測驗中調整語速絕不朗讀題目或答案，避免洩題
      window.showToast?.(`本輪語速已調整為 ${formatRateLabel(sessionRate)}`, "info");
    };
    autoSpeakCb.onchange = () => {
      sessionAutoSpeak = autoSpeakCb.checked;
      syncSessionAudioControlsUI();
    };
    quizSpeakToggleBtn.onclick = () => {
      sessionAutoSpeak = !sessionAutoSpeak;
      if (!sessionAutoSpeak) stopEnglishSpeech();
      syncSessionAudioControlsUI();
      window.SoundFX?.playTap?.();
    };

    function renderLibrarySelector() {
      const options = listQuizLibraryOptions(MASTERY_CONFIG, WORD_DATABASE.length);
      libSelect.innerHTML = options.map((opt) => {
        const prefix = opt.isSystem ? "📚 " : "📝 ";
        const sub = opt.isSystem
          ? `${opt.count} 字`
          : `${opt.count} 字${opt.autoRefill ? "・自動補字" : "・手動範圍"}`;
        return `<option value="${escapeHtml(opt.id)}" ${opt.id === ACTIVE_LIB_ID ? "selected" : ""}>${prefix}${escapeHtml(opt.name)}（${sub}）</option>`;
      }).join("");
      refreshPoolSummaryUI();
    }

    function refreshPoolSummaryUI() {
      const libMeta = getCurrentLibMeta();
      const libMap = getCurrentLibMap();
      const wrongCnt = getWrongPoolCount(WORD_DATABASE, WRONG_BOOK, POOL_RECOGNITION);
      const wrongOpt = container.querySelector("#vocab-count-wrong-opt");
      if (wrongOpt) wrongOpt.textContent = `📌 認讀錯題複習（目前 ${wrongCnt} 題）`;

      const baseWords = libMeta.isSystem
        ? WORD_DATABASE
        : WORD_DATABASE.filter((w) => (libMeta.ids || []).includes(w._idKey));
      const summary = getMasterySummary(baseWords, libMap, libMeta.threshold);

      if (libInfoEl) libInfoEl.textContent = `門檻 ${libMeta.threshold} 次｜熟練 ${summary.masteredBankCount} / ${summary.total} 字`;
      if (libHintEl) {
        libHintEl.textContent = libMeta.isSystem
          ? "目前使用「全系統題庫」：從完整單字庫出題，獨立累計熟練次數。"
          : `目前使用自訂題庫「${libMeta.name}」：只考本題庫收錄的 ${summary.total} 個單字，熟練進度獨立計算！`;
      }
      if (poolBadgeEl) {
        poolBadgeEl.textContent = countSelect.value === "wrong"
          ? `待複習錯題：${wrongCnt} 題`
          : `本題庫可出題：${summary.remaining} 字`;
      }
    }

    libSelect.onchange = async () => {
      ACTIVE_LIB_ID = libSelect.value || SYSTEM_LIBRARY_ID;
      MASTERY_CONFIG = await saveMasteryConfig(getActiveUserId(), db, {
        ...MASTERY_CONFIG,
        selectedQuizLibraryId: ACTIVE_LIB_ID
      });
      refreshPoolSummaryUI();
      window.SoundFX?.playTap?.();
    };

    dirSelect.onchange = () => { quizDirection = dirSelect.value; persistPrefs(); };
    countSelect.onchange = () => { quizCountSetting = countSelect.value; persistPrefs(); refreshPoolSummaryUI(); };

    try {
      const [words, masteryState, wrongBook] = await Promise.all([
        loadSharedWordBank(db, { trialOnly: accessLimits.isTrial, limit: accessLimits.wordLimit }),
        loadWordMasteryState(getActiveUserId(), db),
        loadWrongBook(getActiveUserId(), db)
      ]);
      WORD_DATABASE = words;
      MASTERY_BY_LIB = masteryState.masteryByLibrary;
      MASTERY_CONFIG = reconcileCustomLibraries(WORD_DATABASE, MASTERY_BY_LIB, masteryState.config);
      ACTIVE_LIB_ID = MASTERY_CONFIG.selectedQuizLibraryId || SYSTEM_LIBRARY_ID;
      WRONG_BOOK = wrongBook;
      MASTERY_CONFIG = await saveMasteryConfig(getActiveUserId(), db, MASTERY_CONFIG);

      if (accessLimits.isTrial) {
        container.querySelector("#vocab-trial-banner")?.classList.remove("hidden");
        const upBtn = container.querySelector("#vocab-upgrade-btn");
        if (upBtn) upBtn.onclick = () => openUpgradeGate();
        statusTitle.innerHTML = `<i class="fa-solid fa-bullseye text-cinnabar mr-1.5"></i>核心單字選擇（試用 ${WORD_DATABASE.length} 字）`;
      } else {
        statusTitle.innerHTML = `<i class="fa-solid fa-bullseye text-cinnabar mr-1.5"></i>核心單字選擇（共 ${WORD_DATABASE.length} 字）`;
      }
      renderLibrarySelector();
    } catch (err) {
      statusTitle.textContent = "單字庫載入失敗";
      window.showToast?.(`載入題庫失敗：${err.message}`, "error");
    }

    function shuffleArray(array) {
      const arr = [...array];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    container.querySelector("#vocab-start-btn").onclick = async () => {
      if (WORD_DATABASE.length === 0) {
        window.showToast?.("題庫仍在載入中，請稍候！", "warn");
        return;
      }

      quizDirection = dirSelect.value;
      quizCountSetting = countSelect.value;
      persistPrefs();

      const currentLibMeta = getCurrentLibMeta();
      if (quizCountSetting === "infinite" && !currentLibMeta.isSystem) {
        window.showToast?.("❤️ 三愛心無限闖關僅適用「全系統題庫」，自訂題庫請選擇 10 / 20 / 30 題練習！", "warn");
        countSelect.value = "10";
        quizCountSetting = "10";
        persistPrefs();
        return;
      }

      if (quizCountSetting === "infinite" && store?.getDailyQuotaStatus) {
        const q = store.getDailyQuotaStatus();
        if (q.remaining.heartsRuns <= 0) {
          window.showToast?.(`❤️ 今日三愛心計分場次已達上限（${q.caps.heartsRuns}/${q.caps.heartsRuns} 場），本場為榮譽練習模式（不計點）！`, "info");
        } else {
          window.showToast?.(`❤️ 三愛心挑戰（今日第 ${q.used.heartsRuns + 1}/${q.caps.heartsRuns} 場計分・每滿 10 題 +10，單場封頂 ${store.getRule("streak_point_cap", 100)} 點）`, "info");
        }
      }

      if (quizCountSetting === "wrong") {
        const wrongWords = getWrongPoolWords(WORD_DATABASE, WRONG_BOOK, POOL_RECOGNITION, 10);
        if (wrongWords.length === 0) {
          window.showToast?.("目前沒有待複習的認讀錯題！", "info");
          return;
        }
        activeQuizPool = wrongWords;
      } else {
        MASTERY_CONFIG = reconcileCustomLibraries(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG);
        activeQuizPool = buildQuizPool(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG, {
          libraryId: ACTIVE_LIB_ID,
          excludeMastered: true
        });
        if (activeQuizPool.length === 0) {
          const libMeta = getCurrentLibMeta();
          if (!libMeta.isSystem && (libMeta.ids || []).length === 0) {
            window.showToast?.(`自訂題庫「${libMeta.name}」目前還沒有單字，請先到「個人資料 → 題庫設定」加入單字！`, "warn");
          } else {
            window.showToast?.(`「${libMeta.name}」內單字皆已納入熟練庫！可切換題庫或至個人資料重置。`, "info");
          }
          return;
        }
      }

      if (store?.resetStreakPoints) await store.resetStreakPoints();

      container.querySelector("#vocab-config-panel").classList.add("hidden");
      container.querySelector("#vocab-quiz-panel").classList.remove("hidden");
      window.SoundFX?.playTap?.();
      startQuizSession();
    };

    function startQuizSession() {
      clearAutoNext();
      score = 0;
      wrongCount = 0;
      lives = 3;
      currentIndex = 0;
      sessionSettled = false;
      sessionReviewLog = [];
      roundTestedItems = [];

      if (quizCountSetting === "wrong") {
        quizList = shuffleArray(activeQuizPool).slice(0, 10);
        container.querySelector("#vocab-lives-container").classList.add("hidden");
      } else if (quizCountSetting === "infinite") {
        quizList = shuffleArray(activeQuizPool);
        container.querySelector("#vocab-lives-container").classList.remove("hidden");
        updateLivesDisplay();
      } else {
        const limit = Math.min(parseInt(quizCountSetting, 10) || 10, activeQuizPool.length);
        quizList = shuffleArray(activeQuizPool).slice(0, limit);
        container.querySelector("#vocab-lives-container").classList.add("hidden");
      }

      renderQuestion(false);
    }

    function updateLivesDisplay() {
      container.querySelector("#vocab-lives-container").textContent = "❤️".repeat(lives) + "🖤".repeat(Math.max(0, 3 - lives));
    }

    function getSmartDistractors(correctVal, correctPos, isZh = false) {
      let pool = WORD_DATABASE.filter((w) => {
        const val = isZh ? getWordZh(w) : getWordText(w);
        return val && val.toLowerCase() !== correctVal.toLowerCase() && getWordPos(w) === correctPos;
      });
      if (pool.length < 3) {
        const rest = WORD_DATABASE.filter((w) => {
          const val = isZh ? getWordZh(w) : getWordText(w);
          return val && val.toLowerCase() !== correctVal.toLowerCase() && !pool.includes(w);
        });
        pool = pool.concat(rest);
      }
      pool = shuffleArray(pool);
      const options = [correctVal];
      for (let i = 0; i < pool.length && options.length < 4; i++) {
        const val = isZh ? getWordZh(pool[i]) : getWordText(pool[i]);
        if (val && !options.includes(val)) options.push(val);
      }
      return shuffleArray(options);
    }

    function goNextQuestion() {
      clearAutoNext();
      if (quizCountSetting === "infinite" && lives <= 0) {
        finishSessionFlow();
        return;
      }
      currentIndex++;
      if (quizCountSetting !== "infinite" && currentIndex >= quizList.length) {
        finishSessionFlow();
        return;
      }
      if (quizCountSetting === "infinite" && currentIndex >= quizList.length) {
        quizList = quizList.concat(shuffleArray(activeQuizPool));
      }
      renderQuestion(false);
    }

    function renderQuestion(preserveOptions = false) {
      clearAutoNext();
      const q = quizList[currentIndex % quizList.length];
      const totalStr = quizCountSetting === "infinite" ? "∞" : quizList.length;
      const libMeta = getCurrentLibMeta();
      const libMap = getCurrentLibMap();

      const word = getWordText(q);
      const zh = getWordZh(q);
      const pos = getWordPos(q);
      const curCount = getCorrectCount(libMap[q._idKey]);
      const isZhToEn = quizDirection === "zh-en";

      if (!preserveOptions) {
        answered = false;
        selectedOptVal = null;
        stopEnglishSpeech();
        currentCorrectAnswer = isZhToEn ? word : zh;
        currentOptions = getSmartDistractors(currentCorrectAnswer, pos, !isZhToEn);
        container.querySelector("#vocab-feedback-box").classList.add("hidden");
      }

      container.querySelector("#vocab-stat-correct").textContent = score;
      container.querySelector("#vocab-stat-wrong").textContent = wrongCount;
      container.querySelector("#vocab-progress-badge").textContent = quizCountSetting === "infinite"
        ? `無限挑戰・第 ${currentIndex + 1} 題`
        : `第 ${currentIndex + 1} / ${totalStr} 題`;
      container.querySelector("#vocab-lib-tag").textContent = `${libMeta.name}・已對 ${curCount}/${libMeta.threshold} 次`;

      const labels = ["A", "B", "C", "D"];
      const rateText = formatRateLabel(sessionRate);
      const slowText = formatRateLabel(SLOW_SPEECH_RATE);

      const qContainer = container.querySelector("#vocab-question-content");
      qContainer.innerHTML = `
        <div class="p-5 sm:p-6 rounded-2xl bg-paper border border-[#D8E0EB] text-center space-y-2.5">
          <div class="text-xs font-bold text-mutedText">
            ${isZhToEn ? "請選出符合下方中文解釋的英文單字：" : "請選出下方英文單字的正確中文解釋："}
          </div>
          <div class="flex flex-wrap items-center justify-center gap-3">
            <div class="text-2xl sm:text-3xl font-black text-indigoInk tracking-wide break-words">
              ${escapeHtml(isZhToEn ? zh : word)}
            </div>
            ${pos ? `<span class="px-2.5 py-0.5 rounded-lg bg-white border border-[#CFD9E7] text-xs font-mono font-bold text-mutedText">${escapeHtml(pos)}</span>` : ""}
          </div>
          ${!isZhToEn ? `
            <div class="flex items-center justify-center gap-2 pt-1">
              <button type="button" class="speak-btn vocab-rate-speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk shadow-sm cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${sessionRate}">
                <i class="fa-solid fa-volume-high"></i>
                <span>朗讀 (<span class="rate-tag">${rateText}</span>)</span>
              </button>
              <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk shadow-sm cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${SLOW_SPEECH_RATE}">
                <i class="fa-solid fa-ear-listen"></i>
                <span>慢速 (${slowText})</span>
              </button>
            </div>
          ` : ""}
        </div>

        <!-- 選項列：2×2 四格左右排列，點擊選項後在 [A/B/C/D] 正右邊浮現「✓ 確定」 -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${currentOptions.map((opt, idx) => {
            const isSelected = !answered && selectedOptVal === opt;
            return `
              <div role="button" tabindex="0" data-opt-val="${escapeHtml(opt)}" class="v-opt-btn w-full text-left p-4 rounded-2xl border-2 transition flex items-center gap-2.5 sm:gap-3 cursor-pointer ${
                isSelected
                  ? "border-indigoInk bg-indigo-50/75 ring-2 ring-indigoInk/15 shadow-sm"
                  : "border-[#D8E0EB] hover:border-indigoInk bg-white hover:bg-paper"
              }">
                <span class="w-8 h-8 rounded-lg font-black text-sm flex items-center justify-center shrink-0 ${
                  isSelected ? "bg-indigoInk text-white" : "bg-paperDark text-indigoInk"
                }">${labels[idx]}</span>
                ${isSelected ? `
                  <button type="button" id="v-confirm-opt-btn" class="px-3.5 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-xs sm:text-sm shadow-sm transition flex items-center gap-1 shrink-0 cursor-pointer animate-fade-in">
                    <i class="fa-solid fa-check text-xs"></i>
                    <span>確定</span>
                  </button>
                ` : ""}
                <span class="text-sm sm:text-base font-bold text-inkText leading-snug break-words flex-1">${escapeHtml(opt)}</span>
              </div>
            `;
          }).join("")}
        </div>
      `;

      // 英→中模式首次出題時自動朗讀
      if (!preserveOptions && !isZhToEn && sessionAutoSpeak) {
        setTimeout(() => speakEnglish(word, { rate: sessionRate, userInitiated: false }), 150);
      }

      qContainer.querySelectorAll(".v-opt-btn").forEach((btn) => {
        btn.onclick = () => {
          if (answered) return;
          window.SoundFX?.playTap?.();
          selectedOptVal = btn.getAttribute("data-opt-val");
          renderQuestion(true);
        };
      });

      const confirmBtn = qContainer.querySelector("#v-confirm-opt-btn");
      if (confirmBtn) {
        confirmBtn.onclick = (e) => {
          e.stopPropagation();
          submitAnswer();
        };
      }
    }

    async function submitAnswer() {
      if (answered || !selectedOptVal) return;
      answered = true;

      const q = quizList[currentIndex % quizList.length];
      const word = getWordText(q);
      const zh = getWordZh(q);
      const pos = getWordPos(q);
      const pickedVal = selectedOptVal;
      const isCorrect = pickedVal.trim().toLowerCase() === currentCorrectAnswer.trim().toLowerCase();

      const qContainer = container.querySelector("#vocab-question-content");
      qContainer.querySelector("#v-confirm-opt-btn")?.remove();

      qContainer.querySelectorAll(".v-opt-btn").forEach((b) => {
        b.setAttribute("aria-disabled", "true");
        b.classList.add("pointer-events-none");
        b.classList.remove("border-[#D8E0EB]", "border-indigoInk", "bg-indigo-50/75", "ring-2", "ring-indigoInk/15");
        const val = (b.getAttribute("data-opt-val") || "").trim().toLowerCase();
        if (val === currentCorrectAnswer.trim().toLowerCase()) {
          b.classList.add("border-jade", "bg-emerald-50");
        } else if (val === pickedVal.trim().toLowerCase() && !isCorrect) {
          b.classList.add("border-cinnabar", "bg-rose-50");
        } else {
          b.classList.add("border-[#D8E0EB]", "opacity-70");
        }
      });

      if (isCorrect) {
        score++;
        window.SoundFX?.playCorrect?.();
      } else {
        wrongCount++;
        window.SoundFX?.playWrong?.();
        if (quizCountSetting === "infinite") {
          lives = Math.max(0, lives - 1);
          updateLivesDisplay();
        }
      }

      container.querySelector("#vocab-stat-correct").textContent = score;
      container.querySelector("#vocab-stat-wrong").textContent = wrongCount;

      let attemptRes = null;
      if (q._idKey) {
        attemptRes = await recordWordAttempt(
          getActiveUserId(),
          db,
          MASTERY_BY_LIB,
          MASTERY_CONFIG,
          q._idKey,
          isCorrect,
          ACTIVE_LIB_ID
        );
        roundTestedItems.push({
          item: q,
          isCorrect,
          correctTimes: getCorrectCount(attemptRes.nextStatus),
          threshold: attemptRes.threshold,
          alreadyMastered: isInMasteredBank(attemptRes.nextStatus)
        });
        if (quizCountSetting === "wrong") {
          sessionReviewLog.push({ idKey: q._idKey, word, zh, isCorrect });
        } else if (!isCorrect) {
          await recordWrongWord(getActiveUserId(), db, POOL_RECOGNITION, q._idKey, WRONG_BOOK);
        }
      }

      const feedback = container.querySelector("#vocab-feedback-box");
      feedback.classList.remove("hidden");

      if (isCorrect) {
        const shouldSpeak = sessionAutoSpeak && !window.SoundFX?.isMuted?.();
        let autoPausedByUser = false;

        feedback.className = "p-4 rounded-2xl border bg-emerald-50 border-emerald-300 text-emerald-900 font-bold text-sm flex flex-wrap items-center justify-between gap-2 animate-fade-in";
        feedback.innerHTML = `
          <span><i class="fa-solid fa-circle-check text-jade mr-1.5"></i>答對了！<strong>${escapeHtml(word)}</strong> ＝ ${escapeHtml(zh)}</span>
          <div class="flex items-center gap-2">
            ${renderWordDetailBtnHtml(q._idKey, { word, label: "詳解", size: "xs", extraClass: "vocab-pause-auto-detail" })}
            <button type="button" id="vocab-correct-next-btn" class="px-3 py-1 rounded-lg bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">
              ${shouldSpeak ? "立即下一題 →" : "下一題 →"}
            </button>
          </div>
        `;

        const scheduleAdvance = (ms = 420) => {
          if (autoPausedByUser) return;
          clearAutoNext();
          autoNextTimer = setTimeout(() => {
            autoNextTimer = null;
            if (!autoPausedByUser) goNextQuestion();
          }, ms);
        };

        feedback.querySelector("#vocab-correct-next-btn").onclick = () => {
          autoPausedByUser = true;
          clearAutoNext();
          stopEnglishSpeech();
          goNextQuestion();
        };
        const detailTrigger = feedback.querySelector(".vocab-pause-auto-detail");
        if (detailTrigger) {
          detailTrigger.addEventListener("click", () => {
            autoPausedByUser = true;
            clearAutoNext();
          });
        }

        if (shouldSpeak) {
          const started = speakEnglish(word, {
            rate: sessionRate,
            userInitiated: false,
            onEnd: () => scheduleAdvance(350)
          });
          if (!started) scheduleAdvance(550);
        } else {
          scheduleAdvance(550);
        }
      } else {
        if (sessionAutoSpeak) {
          setTimeout(() => speakEnglish(word, { rate: sessionRate, userInitiated: false }), 180);
        }
        // 答錯：下方展開詳解卡 ＋ 明確「下一題 →」按鈕
        const rateText = formatRateLabel(sessionRate);
        const slowText = formatRateLabel(SLOW_SPEECH_RATE);
        const isLast = (quizCountSetting === "infinite" && lives <= 0) || (quizCountSetting !== "infinite" && currentIndex + 1 >= quizList.length);
        feedback.className = "p-5 rounded-2xl border-2 border-rose-200 bg-rose-50/75 space-y-3.5 animate-fade-in";
        feedback.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-black text-cinnabar">
              <i class="fa-solid fa-circle-xmark mr-1.5"></i>答錯了！來複習一下正確詳解：
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" class="speak-btn vocab-rate-speak-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${sessionRate}">
                <i class="fa-solid fa-volume-high"></i>
                <span>朗讀 (<span class="rate-tag">${rateText}</span>)</span>
              </button>
              <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(word)}" data-speak-rate="${SLOW_SPEECH_RATE}">
                <i class="fa-solid fa-ear-listen"></i>
                <span>慢速 (${slowText})</span>
              </button>
              ${renderWordDetailBtnHtml(q._idKey, { word, label: "詳細解說與例句", size: "sm" })}
            </div>
          </div>

          <div class="p-4 rounded-xl bg-white border border-[#D8E0EB] space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xl font-black text-indigoInk">${escapeHtml(word)}</span>
              ${pos ? `<span class="px-2 py-0.5 rounded bg-paperDark text-xs font-mono font-bold text-mutedText">${escapeHtml(pos)}</span>` : ""}
            </div>
            <div class="text-sm font-bold text-inkText">${escapeHtml(zh)}</div>
          </div>

          <div class="flex justify-end">
            <button type="button" id="vocab-wrong-next-btn" class="w-full sm:w-auto px-8 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
              ${isLast ? `完成測驗並看彙整 <i class="fa-solid fa-trophy ml-1"></i>` : `下一題 <i class="fa-solid fa-arrow-right ml-1"></i>`}
            </button>
          </div>
        `;
        feedback.querySelector("#vocab-wrong-next-btn").onclick = goNextQuestion;
      }
    }

    async function settleVocabSession() {
      if (sessionSettled) return 0;
      sessionSettled = true;

      const isHeartsMode = quizCountSetting === "infinite";
      const fallbackPoints = store?.calcPracticePoints
        ? store.calcPracticePoints("vocabulary", score, { isHeartsMode })
        : score * 5;
      let earnedPoints = fallbackPoints;
      try {
        if (typeof window.recordPracticeResult === "function") {
          const res = await window.recordPracticeResult("vocabulary", { correctCount: score, isHeartsMode });
          if (res && typeof res.earnedPoints === "number") earnedPoints = res.earnedPoints;
          if (res?.capped) {
            if (res.capReason === "hearts_runs_limit") {
              window.showToast?.("❤️ 今日三愛心計分場次（3 場）已用完，本場為榮譽練習不加點，明天 00:00 重置！", "info");
            } else if (res.capReason === "daily_quiz_cap" || res.capReason === "daily_total_cap") {
              window.showToast?.(`📊 今日測驗或全站點數已達上限（本次實得 +${earnedPoints} 點），明天 00:00 重置！`, "info");
            } else if (res.capReason === "hearts_run_cap") {
              window.showToast?.(`🏆 太強了！已達三愛心單場給點封頂（+${earnedPoints} 點）！`, "success");
            }
          }
        }
        const activeId = getActiveUserId();
        const latestProfile = store?.getState?.()?.profile;
        if (activeId && activeId !== "GUEST" && activeId !== "50TEST" && latestProfile) {
          await db.ref(`licenses/${activeId}`).update({
            coins: Number(latestProfile.points ?? 0),
            cards: latestProfile.cards || {}
          }).catch(() => {});
        }
        window.forceSyncHeaderFromStore?.();
      } catch (err) {
        console.error("單字練習同步失敗:", err);
      }
      return earnedPoints;
    }

    async function finishSessionFlow() {
      clearAutoNext();
      stopEnglishSpeech();
      if (quizCountSetting === "wrong" && sessionReviewLog.length > 0) {
        const decisions = await showWrongReviewModal({
          poolLabel: "認讀錯題複習",
          items: sessionReviewLog
        });
        await batchApplyWrongReview(getActiveUserId(), db, POOL_RECOGNITION, decisions, WRONG_BOOK);
      }

      const earnedPoints = await settleVocabSession();
      const libMeta = getCurrentLibMeta();

      await showQuizResultModal({
        unitName: "核心單字選擇題",
        libraryName: libMeta.name,
        mode: quizCountSetting === "infinite" ? "infinite" : "normal",
        score,
        wrongCount,
        totalQuestions: quizCountSetting === "infinite" ? score + wrongCount : quizList.length,
        earnedPoints,
        testedItems: roundTestedItems,
        onCommitMastered: async (selectedIds) => {
          const added = await commitWordsToMasteredBank(getActiveUserId(), db, MASTERY_BY_LIB, selectedIds, ACTIVE_LIB_ID);
          await removeWordsFromAllWrongPools(getActiveUserId(), db, selectedIds, WRONG_BOOK);
          if (!libMeta.isSystem && libMeta.autoRefill) {
            MASTERY_CONFIG = reconcileCustomLibraries(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG);
            await saveMasteryConfig(getActiveUserId(), db, MASTERY_CONFIG);
          }
          if (added > 0) {
            window.showToast?.(`已將 ${added} 個單字納入「${libMeta.name}」熟練庫！`, "success");
          }
        },
        primaryText: "再練一輪",
        secondaryText: "返回測驗大廳",
        onPrimary: () => {
          container.querySelector("#vocab-quiz-panel").classList.add("hidden");
          container.querySelector("#vocab-config-panel").classList.remove("hidden");
          renderLibrarySelector();
        },
        onSecondary: () => {
          window.location.hash = "lobby";
        }
      });
    }

    this._cleanup = () => clearAutoNext();
  },

  destroy: function () {
    if (typeof this._cleanup === "function") this._cleanup();
    stopEnglishSpeech();
  }
};

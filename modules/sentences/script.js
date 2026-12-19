// modules/sentences/script.js
// 生活情境句子選擇題（比照成語網頁邏輯）：
// - 出題題庫可選「📚 全系統題庫」或「📝 自訂題庫」
// - 點擊選項後於 [A/B/C/D] 正右邊浮現「✓ 確定」；答對自動下一題，答錯展開完整詳解＋「下一題 →」按鈕
// - 支援本輪語速調整（0.7x~1.3x）與本輪發音開關，並顯示朗讀實際倍率與慢速 0.7x
// - 結算時顯示「本回合彙整勾選表」統一納入熟練庫

import {
  getFirebaseDb,
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  getSpeechRate,
  formatRateLabel,
  getAutoSpeakDefault,
  SLOW_SPEECH_RATE,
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
  getCachedSentence,
  fetchSentencesOnDemand,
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

const PREFS_KEY_PREFIX = "gept_sentences_prefs_v3_";

function loadSenPrefs(uid) {
  const defaults = { count: "10" };
  try {
    const raw = localStorage.getItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return { count: ["10", "20", "infinite", "wrong"].includes(p?.count) ? p.count : defaults.count };
  } catch {
    return defaults;
  }
}

function saveSenPrefs(uid, prefs) {
  try { localStorage.setItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`, JSON.stringify(prefs)); } catch {}
}

export default {
  id: "sentences",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const getActiveUserId = () => (store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST");
    const accessLimits = getAccessLimits();
    const savedPrefs = loadSenPrefs(getActiveUserId());

    let WORD_DATABASE = [];
    let MASTERY_BY_LIB = { [SYSTEM_LIBRARY_ID]: {} };
    let MASTERY_CONFIG = createDefaultWordMasteryConfig();
    let ACTIVE_LIB_ID = SYSTEM_LIBRARY_ID;
    let WRONG_BOOK = createEmptyWrongBook();

    let quizCountSetting = savedPrefs.count;
    let sessionAutoSpeak = getAutoSpeakDefault();
    let sessionRate = getSpeechRate();

    let activeQuizPool = [];
    let quizList = [];
    let currentOptions = [];
    let selectedOptVal = null;
    let currentSelectedSen = null;
    let sessionReviewLog = [];
    let roundTestedItems = [];
    let currentIndex = 0;
    let score = 0;
    let wrongCount = 0;
    let lives = 3;
    let answered = false;
    let currentCorrectAnswer = "";
    let currentFullSentence = "";
    let sessionSettled = false;
    let autoNextTimer = null;

    const clearAutoNext = () => {
      if (autoNextTimer) {
        clearTimeout(autoNextTimer);
        autoNextTimer = null;
      }
    };

    const persistPrefs = () => saveSenPrefs(getActiveUserId(), { count: quizCountSetting });

    container.innerHTML = `
      <div class="space-y-4 pb-10 animate-fade-in">
        <div class="academy-card p-4 flex flex-wrap items-center justify-between gap-3">
          <button type="button" id="sen-back-btn" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 border border-[#CFD9E7] text-xs font-bold text-indigoInk transition cursor-pointer">
            <i class="fa-solid fa-arrow-left mr-1"></i> 返回測驗大廳
          </button>
          <div class="font-serif font-black text-base text-indigoInk" id="sen-status-title">
            <i class="fa-solid fa-comments text-jade mr-1.5"></i>生活情境句子・連線中...
          </div>
          <div class="flex items-center gap-2 text-xs font-bold">
            <span id="sen-lives-container" class="hidden text-base tracking-widest">❤️❤️❤️</span>
            <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-jade border border-emerald-200">✓ <span id="sen-stat-correct">0</span></span>
            <span class="px-2.5 py-1 rounded-lg bg-rose-50 text-cinnabar border border-rose-200">✗ <span id="sen-stat-wrong">0</span></span>
          </div>
        </div>

        <div class="academy-card p-5 sm:p-7 space-y-6">
          <div id="sen-config-panel" class="space-y-5">
            <div class="pb-3 border-b border-[#E9EFF6]">
              <h2 class="font-serif text-xl font-black text-indigoInk">生活情境句子選擇設定</h2>
              <p class="text-xs sm:text-sm text-mutedText mt-0.5">在真實生活英文例句中選出正確單字；答對自動下一題，答錯展開完整詳解與例句跟讀</p>
            </div>

            <div id="sen-trial-banner" class="hidden flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
              <span><i class="fa-solid fa-lock text-amber-600 mr-1"></i>試用版開放前 50 個單字情境例句，輸入序號可解鎖全部題庫</span>
              <button type="button" id="sen-upgrade-btn" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black shrink-0 cursor-pointer">輸入序號</button>
            </div>

            <div class="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div class="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <label for="sen-library-select" class="text-xs sm:text-sm font-black text-indigoInk shrink-0">
                    <i class="fa-solid fa-layer-group text-cinnabar mr-1"></i>出題題庫：
                  </label>
                  <select id="sen-library-select" class="flex-1 min-w-[200px] max-w-md bg-white border border-indigo-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer"></select>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span id="sen-lib-info" class="font-mono text-[11px] font-bold text-indigoInk bg-white px-2.5 py-1 rounded-lg border border-indigo-200">載入中...</span>
                  <a href="#profile" class="text-xs font-black text-cinnabar hover:underline shrink-0">
                    <i class="fa-solid fa-sliders mr-0.5"></i>題庫設定
                  </a>
                </div>
              </div>
              <p id="sen-lib-hint" class="text-[11px] text-indigoInk/80"></p>
            </div>

            <div>
              <label for="sen-count-select" class="block text-xs font-black text-indigoInk mb-1.5">題數與挑戰模式</label>
              <select id="sen-count-select" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-sm font-bold text-inkText cursor-pointer">
                <option value="10" ${quizCountSetting === "10" ? "selected" : ""}>10 題情境特訓</option>
                <option value="20" ${quizCountSetting === "20" ? "selected" : ""}>20 題挑戰</option>
                <option value="infinite" ${quizCountSetting === "infinite" ? "selected" : ""}>❤️ 無限題（三條命挑戰）</option>
                <option id="sen-count-wrong-opt" value="wrong" ${quizCountSetting === "wrong" ? "selected" : ""}>📌 認讀錯題複習（0 題）</option>
              </select>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-paperDark/60 border border-[#D8E0EB] text-xs font-bold text-inkText">
              <div class="flex flex-wrap items-center gap-3">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="sen-auto-speak" ${sessionAutoSpeak ? "checked" : ""} class="w-4 h-4 accent-cinnabar" />
                  <span><i class="fa-solid fa-volume-high text-indigoInk mr-1"></i>本輪自動發音</span>
                </label>
                ${renderRateSelectHtml("sen-config-rate", sessionRate)}
              </div>
              <span id="sen-pool-badge" class="px-3 py-1 rounded-full bg-white border border-[#CFD9E7] text-indigoInk font-mono">可出題：--</span>
            </div>

            <button type="button" id="sen-start-btn" class="w-full py-3.5 rounded-xl bg-jade hover:bg-emerald-700 text-white font-black text-base shadow transition cursor-pointer btn-storybook">
              <i class="fa-solid fa-play mr-1.5"></i>開始情境句子測驗
            </button>
          </div>

          <div id="sen-quiz-panel" class="hidden space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
              <div class="flex flex-wrap items-center gap-2">
                <span id="sen-progress-badge" class="px-3 py-1 rounded-full bg-jade text-white text-xs font-black">第 1 / 10 題</span>
                <span id="sen-lib-tag" class="px-2.5 py-1 rounded-full bg-paperDark text-indigoInk border border-[#CFD9E7] text-[11px] font-bold">--</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="sen-quiz-speak-toggle" class="px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer"></button>
                ${renderRateSelectHtml("sen-quiz-rate", sessionRate)}
              </div>
            </div>

            <div id="sen-question-content" class="space-y-4 min-h-[210px]"></div>
            <div id="sen-feedback-box" class="hidden"></div>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#sen-back-btn").onclick = () => {
      clearAutoNext();
      stopEnglishSpeech();
      window.location.hash = "lobby";
    };

    const statusTitle = container.querySelector("#sen-status-title");
    const libSelect = container.querySelector("#sen-library-select");
    const libInfoEl = container.querySelector("#sen-lib-info");
    const libHintEl = container.querySelector("#sen-lib-hint");
    const poolBadgeEl = container.querySelector("#sen-pool-badge");
    const countSelect = container.querySelector("#sen-count-select");
    const autoSpeakCb = container.querySelector("#sen-auto-speak");
    const configRateSel = container.querySelector("#sen-config-rate");
    const quizRateSel = container.querySelector("#sen-quiz-rate");
    const quizSpeakToggleBtn = container.querySelector("#sen-quiz-speak-toggle");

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
      container.querySelectorAll(".sen-rate-speak-btn").forEach((btn) => {
        btn.setAttribute("data-speak-rate", String(sessionRate));
        const lbl = btn.querySelector(".rate-tag");
        if (lbl) lbl.textContent = formatRateLabel(sessionRate);
      });
    }

    syncSessionAudioControlsUI();

    configRateSel.onchange = () => {
      sessionRate = Number(configRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      speakEnglish("Let's practice English sentences.", { rate: sessionRate, userInitiated: true });
    };
    quizRateSel.onchange = () => {
      sessionRate = Number(quizRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      // 測驗中調整語速絕不朗讀答案或句子，避免洩題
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
        const sub = opt.isSystem ? `${opt.count} 字` : `${opt.count} 字${opt.autoRefill ? "・自動補字" : "・手動範圍"}`;
        return `<option value="${escapeHtml(opt.id)}" ${opt.id === ACTIVE_LIB_ID ? "selected" : ""}>${prefix}${escapeHtml(opt.name)}（${sub}）</option>`;
      }).join("");
      refreshPoolSummaryUI();
    }

    function refreshPoolSummaryUI() {
      const libMeta = getCurrentLibMeta();
      const libMap = getCurrentLibMap();
      const wrongCnt = getWrongPoolCount(WORD_DATABASE, WRONG_BOOK, POOL_RECOGNITION);
      const wrongOpt = container.querySelector("#sen-count-wrong-opt");
      if (wrongOpt) wrongOpt.textContent = `📌 認讀錯題複習（目前 ${wrongCnt} 題）`;

      const baseWords = libMeta.isSystem ? WORD_DATABASE : WORD_DATABASE.filter((w) => (libMeta.ids || []).includes(w._idKey));
      const summary = getMasterySummary(baseWords, libMap, libMeta.threshold);

      if (libInfoEl) libInfoEl.textContent = `門檻 ${libMeta.threshold} 次｜熟練 ${summary.masteredBankCount} / ${summary.total} 字`;
      if (libHintEl) {
        libHintEl.textContent = libMeta.isSystem
          ? "目前使用「全系統題庫」：從完整單字庫抽取生活情境句。"
          : `目前使用自訂題庫「${libMeta.name}」：只針對本題庫收錄的 ${summary.total} 個單字出情境句！`;
      }
      if (poolBadgeEl) {
        poolBadgeEl.textContent = countSelect.value === "wrong"
          ? `待複習錯題：${wrongCnt} 題`
          : `本題庫可出題：${summary.remaining} 字`;
      }
    }

    libSelect.onchange = async () => {
      ACTIVE_LIB_ID = libSelect.value || SYSTEM_LIBRARY_ID;
      MASTERY_CONFIG = await saveMasteryConfig(getActiveUserId(), db, { ...MASTERY_CONFIG, selectedQuizLibraryId: ACTIVE_LIB_ID });
      refreshPoolSummaryUI();
      window.SoundFX?.playTap?.();
    };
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
        container.querySelector("#sen-trial-banner")?.classList.remove("hidden");
        const upBtn = container.querySelector("#sen-upgrade-btn");
        if (upBtn) upBtn.onclick = () => openUpgradeGate();
        statusTitle.innerHTML = `<i class="fa-solid fa-comments text-jade mr-1.5"></i>生活情境句子（試用 ${WORD_DATABASE.length} 字）`;
      } else {
        statusTitle.innerHTML = `<i class="fa-solid fa-comments text-jade mr-1.5"></i>生活情境句子（共 ${WORD_DATABASE.length} 字）`;
      }
      renderLibrarySelector();
    } catch (err) {
      statusTitle.textContent = "載入失敗";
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

    container.querySelector("#sen-start-btn").onclick = async () => {
      if (WORD_DATABASE.length === 0) {
        window.showToast?.("題庫仍在載入中，請稍候！", "warn");
        return;
      }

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
        activeQuizPool = buildQuizPool(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG, { libraryId: ACTIVE_LIB_ID, excludeMastered: true });
        if (activeQuizPool.length === 0) {
          const libMeta = getCurrentLibMeta();
          window.showToast?.(
            !libMeta.isSystem && (libMeta.ids || []).length === 0
              ? `自訂題庫「${libMeta.name}」目前還沒有單字，請先至個人資料加入單字！`
              : `「${libMeta.name}」內單字皆已納入熟練庫！`,
            "warn"
          );
          return;
        }
      }

      const startBtn = container.querySelector("#sen-start-btn");
      startBtn.disabled = true;
      startBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>正在載入情境例句...`;

      if (store?.resetStreakPoints) await store.resetStreakPoints();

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
        container.querySelector("#sen-lives-container").classList.add("hidden");
      } else if (quizCountSetting === "infinite") {
        quizList = shuffleArray(activeQuizPool);
        container.querySelector("#sen-lives-container").classList.remove("hidden");
        updateLivesDisplay();
      } else {
        const limit = Math.min(parseInt(quizCountSetting, 10) || 10, activeQuizPool.length);
        quizList = shuffleArray(activeQuizPool).slice(0, limit);
        container.querySelector("#sen-lives-container").classList.add("hidden");
      }

      await fetchSentencesOnDemand(db, quizList.slice(0, 15).map((w) => w._idKey));

      startBtn.disabled = false;
      startBtn.innerHTML = `<i class="fa-solid fa-play mr-1.5"></i>開始情境句子測驗`;

      container.querySelector("#sen-config-panel").classList.add("hidden");
      container.querySelector("#sen-quiz-panel").classList.remove("hidden");
      window.SoundFX?.playTap?.();
      renderQuestion(false);
    };

    function updateLivesDisplay() {
      container.querySelector("#sen-lives-container").textContent = "❤️".repeat(lives) + "🖤".repeat(Math.max(0, 3 - lives));
    }

    function getSmartDistractors(correctVal, correctPos) {
      let pool = WORD_DATABASE.filter((w) => {
        const val = getWordText(w);
        return val && val.toLowerCase() !== correctVal.toLowerCase() && getWordPos(w) === correctPos;
      });
      if (pool.length < 3) {
        const rest = WORD_DATABASE.filter((w) => {
          const val = getWordText(w);
          return val && val.toLowerCase() !== correctVal.toLowerCase() && !pool.includes(w);
        });
        pool = pool.concat(rest);
      }
      pool = shuffleArray(pool);
      const options = [correctVal];
      for (let i = 0; i < pool.length && options.length < 4; i++) {
        const val = getWordText(pool[i]);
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
      fetchSentencesOnDemand(db, quizList.slice(currentIndex, currentIndex + 5).map((w) => w._idKey));
      renderQuestion(false);
    }

    async function renderQuestion(preserveOptions = false) {
      clearAutoNext();
      const q = quizList[currentIndex % quizList.length];
      if (!preserveOptions && !getCachedSentence(q._idKey)) {
        await fetchSentencesOnDemand(db, [q._idKey]);
      }

      const totalStr = quizCountSetting === "infinite" ? "∞" : quizList.length;
      const libMeta = getCurrentLibMeta();
      const libMap = getCurrentLibMap();
      const word = getWordText(q);
      const pos = getWordPos(q);
      const curCount = getCorrectCount(libMap[q._idKey]);

      if (!preserveOptions) {
        answered = false;
        selectedOptVal = null;
        stopEnglishSpeech();
        container.querySelector("#sen-feedback-box").classList.add("hidden");

        const cachedSens = getCachedSentence(q._idKey) || {};
        const availableSentences = [];
        for (let i = 1; i <= 5; i++) {
          const sText = cachedSens[`sen${i}`];
          const sZh = cachedSens[`sen_zh${i}`];
          if (sText && String(sText).trim()) {
            availableSentences.push({ sentence: String(sText).trim(), zh: String(sZh || "").trim() });
          }
        }
        currentSelectedSen = availableSentences.length > 0
          ? availableSentences[Math.floor(Math.random() * availableSentences.length)]
          : { sentence: `Always practice (${word}) in your daily life.`, zh: `在日常生活中隨時練習 ${word}。` };

        const match = currentSelectedSen.sentence.match(/\(([^)]+)\)/);
        currentCorrectAnswer = (match ? match[1] : word).trim();
        currentFullSentence = currentSelectedSen.sentence.replace(/\(([^)]+)\)/g, "$1");
        currentOptions = getSmartDistractors(currentCorrectAnswer, pos);
      }

      container.querySelector("#sen-stat-correct").textContent = score;
      container.querySelector("#sen-stat-wrong").textContent = wrongCount;
      container.querySelector("#sen-progress-badge").textContent = quizCountSetting === "infinite"
        ? `無限挑戰・第 ${currentIndex + 1} 題`
        : `第 ${currentIndex + 1} / ${totalStr} 題`;
      container.querySelector("#sen-lib-tag").textContent = `${libMeta.name}・已對 ${curCount}/${libMeta.threshold} 次`;

      const maskedSentence = currentSelectedSen.sentence.replace(
        /\([^)]+\)/,
        `<span class="inline-block px-3 py-0.5 mx-1 rounded-lg bg-amber-100 border-b-2 border-cinnabar text-cinnabar font-black">_____</span>`
      );
      const labels = ["A", "B", "C", "D"];

      const qContainer = container.querySelector("#sen-question-content");
      qContainer.innerHTML = `
        <div class="p-5 sm:p-6 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
          <div class="text-xs font-bold text-indigoInk/80 flex items-center gap-1.5">
            <i class="fa-solid fa-lightbulb text-amber-500"></i>
            <span>中文提示：${escapeHtml(currentSelectedSen.zh || "請依上下文選出最適當的單字")}</span>
          </div>
          <div id="sen-sentence-box" class="text-lg sm:text-xl font-bold text-indigoInk leading-relaxed tracking-wide">
            ${maskedSentence}
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${currentOptions.map((opt, idx) => {
            const isSelected = !answered && selectedOptVal === opt;
            return `
              <div role="button" tabindex="0" data-opt-val="${escapeHtml(opt)}" class="s-opt-btn w-full text-left p-4 rounded-2xl border-2 transition flex items-center gap-2.5 sm:gap-3 cursor-pointer ${
                isSelected
                  ? "border-indigoInk bg-indigo-50/75 ring-2 ring-indigoInk/15 shadow-sm"
                  : "border-[#D8E0EB] hover:border-indigoInk bg-white hover:bg-paper"
              }">
                <span class="w-8 h-8 rounded-lg font-black text-sm flex items-center justify-center shrink-0 ${
                  isSelected ? "bg-indigoInk text-white" : "bg-paperDark text-indigoInk"
                }">${labels[idx]}</span>
                ${isSelected ? `
                  <button type="button" id="s-confirm-opt-btn" class="px-3.5 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-xs sm:text-sm shadow-sm transition flex items-center gap-1 shrink-0 cursor-pointer animate-fade-in">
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

      qContainer.querySelectorAll(".s-opt-btn").forEach((btn) => {
        btn.onclick = () => {
          if (answered) return;
          window.SoundFX?.playTap?.();
          selectedOptVal = btn.getAttribute("data-opt-val");
          renderQuestion(true);
        };
      });

      const confirmBtn = qContainer.querySelector("#s-confirm-opt-btn");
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

      const qContainer = container.querySelector("#sen-question-content");
      qContainer.querySelector("#s-confirm-opt-btn")?.remove();

      const senBox = container.querySelector("#sen-sentence-box");
      if (senBox) {
        senBox.innerHTML = escapeHtml(currentFullSentence).replace(
          new RegExp(`(${currentCorrectAnswer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"),
          `<span class="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 font-black">$1</span>`
        );
      }

      qContainer.querySelectorAll(".s-opt-btn").forEach((b) => {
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

      container.querySelector("#sen-stat-correct").textContent = score;
      container.querySelector("#sen-stat-wrong").textContent = wrongCount;

      let attemptRes = null;
      if (q._idKey) {
        attemptRes = await recordWordAttempt(getActiveUserId(), db, MASTERY_BY_LIB, MASTERY_CONFIG, q._idKey, isCorrect, ACTIVE_LIB_ID);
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

      const feedback = container.querySelector("#sen-feedback-box");
      feedback.classList.remove("hidden");

      if (isCorrect) {
        // 第 5 點核心規則：有開本輪發音且未靜音 → 等整句朗讀完畢 (onEnd) 才跳下一題；沒開發音 → 直接下一題
        const shouldWaitForSpeech = sessionAutoSpeak && !window.SoundFX?.isMuted?.();
        let autoPausedByUser = false;

        feedback.className = "p-4 rounded-2xl border bg-emerald-50 border-emerald-300 text-emerald-900 font-bold text-sm flex flex-wrap items-center justify-between gap-2 animate-fade-in";
        feedback.innerHTML = `
          <span>
            <i class="fa-solid fa-circle-check text-jade mr-1.5"></i>答對了！<strong>${escapeHtml(currentCorrectAnswer)}</strong>（${escapeHtml(zh)}）
            ${shouldWaitForSpeech ? `<span id="sen-auto-status" class="ml-1.5 text-xs font-bold text-jade"><i class="fa-solid fa-volume-high mr-1"></i>朗讀例句中，唸完自動下一題...</span>` : ""}
          </span>
          <div class="flex items-center gap-2">
            ${renderWordDetailBtnHtml(q._idKey, { word, label: "詳解", size: "xs", extraClass: "sen-pause-auto-detail" })}
            <button type="button" id="sen-correct-next-btn" class="px-3 py-1 rounded-lg bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">
              ${shouldWaitForSpeech ? "跳過朗讀・下一題 →" : "下一題 →"}
            </button>
          </div>
        `;

        const scheduleAdvance = (ms = 350) => {
          if (autoPausedByUser) return;
          clearAutoNext();
          autoNextTimer = setTimeout(() => {
            autoNextTimer = null;
            if (!autoPausedByUser) goNextQuestion();
          }, ms);
        };

        feedback.querySelector("#sen-correct-next-btn").onclick = () => {
          autoPausedByUser = true;
          clearAutoNext();
          stopEnglishSpeech();
          goNextQuestion();
        };

        const detailBtn = feedback.querySelector(".sen-pause-auto-detail");
        if (detailBtn) {
          detailBtn.addEventListener("click", () => {
            autoPausedByUser = true;
            clearAutoNext();
            const st = feedback.querySelector("#sen-auto-status");
            if (st) st.textContent = "（已暫停自動跳題，看完詳解請按下一題）";
          });
        }

        if (shouldWaitForSpeech) {
          const started = speakEnglish(currentFullSentence, {
            rate: sessionRate,
            userInitiated: false,
            onEnd: () => {
              if (autoPausedByUser) return;
              scheduleAdvance(320);
            }
          });
          if (!started) scheduleAdvance(450);
        } else {
          // 沒有選發音：直接進入下一題
          scheduleAdvance(450);
        }
      } else {
        if (sessionAutoSpeak) {
          setTimeout(() => speakEnglish(currentFullSentence, { rate: sessionRate, userInitiated: false }), 180);
        }
        const rateText = formatRateLabel(sessionRate);
        const slowText = formatRateLabel(SLOW_SPEECH_RATE);
        const isLast = (quizCountSetting === "infinite" && lives <= 0) || (quizCountSetting !== "infinite" && currentIndex + 1 >= quizList.length);
        feedback.className = "p-5 rounded-2xl border-2 border-rose-200 bg-rose-50/75 space-y-3.5 animate-fade-in";
        feedback.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-black text-cinnabar">
              <i class="fa-solid fa-circle-xmark mr-1.5"></i>答錯了！正確答案是 <strong>${escapeHtml(currentCorrectAnswer)}</strong>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" class="speak-btn sen-rate-speak-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentFullSentence)}" data-speak-rate="${sessionRate}">
                <i class="fa-solid fa-volume-high"></i>
                <span>朗讀例句 (<span class="rate-tag">${rateText}</span>)</span>
              </button>
              <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentFullSentence)}" data-speak-rate="${SLOW_SPEECH_RATE}">
                <i class="fa-solid fa-ear-listen"></i>
                <span>慢速 (${slowText})</span>
              </button>
              <button type="button" class="speak-btn sen-rate-speak-btn inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentCorrectAnswer)}" data-speak-rate="${sessionRate}">
                <i class="fa-solid fa-spell-check"></i>
                <span>唸單字</span>
              </button>
              ${renderWordDetailBtnHtml(q._idKey, { word, label: "詳細解說與全部例句", size: "sm" })}
            </div>
          </div>

          <div class="p-4 rounded-xl bg-white border border-[#D8E0EB] space-y-1.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-lg font-black text-indigoInk">${escapeHtml(currentCorrectAnswer)}</span>
              ${pos ? `<span class="px-2 py-0.5 rounded bg-paperDark text-xs font-mono font-bold text-mutedText">${escapeHtml(pos)}</span>` : ""}
              <span class="text-sm font-bold text-inkText">${escapeHtml(zh)}</span>
            </div>
            <p class="text-sm font-bold text-indigoInk">${escapeHtml(currentFullSentence)}</p>
            ${currentSelectedSen?.zh ? `<p class="text-xs text-mutedText">${escapeHtml(currentSelectedSen.zh)}</p>` : ""}
          </div>

          <div class="flex justify-end">
            <button type="button" id="sen-wrong-next-btn" class="w-full sm:w-auto px-8 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
              ${isLast ? `完成測驗並看彙整 <i class="fa-solid fa-trophy ml-1"></i>` : `下一題 <i class="fa-solid fa-arrow-right ml-1"></i>`}
            </button>
          </div>
        `;
        feedback.querySelector("#sen-wrong-next-btn").onclick = goNextQuestion;
      }
    }

    async function settleSession() {
      if (sessionSettled) return 0;
      sessionSettled = true;
      const isHeartsMode = quizCountSetting === "infinite";
      const fallbackPoints = store?.calcPracticePoints
        ? store.calcPracticePoints("sentences", score, { isHeartsMode })
        : score * 5;
      let earnedPoints = fallbackPoints;
      try {
        if (typeof window.recordPracticeResult === "function") {
          const res = await window.recordPracticeResult("sentences", { correctCount: score, isHeartsMode });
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
        const latestPoints = store?.getState?.()?.profile?.points;
        if (activeId && activeId !== "GUEST" && activeId !== "50TEST" && typeof latestPoints === "number") {
          await db.ref(`licenses/${activeId}`).update({ coins: latestPoints }).catch(() => {});
        }
        window.forceSyncHeaderFromStore?.();
      } catch (err) {
        console.error("情境句子同步失敗:", err);
      }
      return earnedPoints;
    }

    async function finishSessionFlow() {
      clearAutoNext();
      stopEnglishSpeech();
      if (quizCountSetting === "wrong" && sessionReviewLog.length > 0) {
        const decisions = await showWrongReviewModal({ poolLabel: "認讀錯題複習", items: sessionReviewLog });
        await batchApplyWrongReview(getActiveUserId(), db, POOL_RECOGNITION, decisions, WRONG_BOOK);
      }

      const earnedPoints = await settleSession();
      const libMeta = getCurrentLibMeta();

      await showQuizResultModal({
        unitName: "生活情境句子選擇",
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
          container.querySelector("#sen-quiz-panel").classList.add("hidden");
          container.querySelector("#sen-config-panel").classList.remove("hidden");
          renderLibrarySelector();
        },
        onSecondary: () => { window.location.hash = "lobby"; }
      });
    }

    this._cleanup = () => clearAutoNext();
  },

  destroy: function () {
    if (typeof this._cleanup === "function") this._cleanup();
    stopEnglishSpeech();
  }
};

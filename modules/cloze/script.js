// modules/cloze/script.js
// 智慧克漏字拼寫填空：全系統題庫／自訂題庫獨立對應 ＋ 本輪語速 (0.7x~1.3x) 與發音開關 ＋ 結算熟練彙整表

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
  getWordZh
} from "../../assets/js/wordMastery.js?v=20261212a";
import {
  POOL_SPELLING,
  createEmptyWrongBook,
  loadWrongBook,
  recordWrongWord,
  batchApplyWrongReview,
  removeWordsFromAllWrongPools,
  getWrongPoolCount,
  getWrongPoolWords,
  showWrongReviewModal
} from "../../assets/js/wrongBook.js?v=20261212a";

const PREFS_KEY_PREFIX = "gept_cloze_prefs_v3_";

function loadClozePrefs(uid) {
  const defaults = { count: "10", firstLetterHint: true };
  try {
    const raw = localStorage.getItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return {
      count: ["10", "20", "infinite", "wrong"].includes(p?.count) ? p.count : defaults.count,
      firstLetterHint: p?.firstLetterHint !== undefined ? Boolean(p.firstLetterHint) : defaults.firstLetterHint
    };
  } catch {
    return defaults;
  }
}

function saveClozePrefs(uid, prefs) {
  try { localStorage.setItem(`${PREFS_KEY_PREFIX}${uid || "50TEST"}`, JSON.stringify(prefs)); } catch {}
}

export default {
  id: "cloze",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const getActiveUserId = () => (store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST");
    const accessLimits = getAccessLimits();
    const savedPrefs = loadClozePrefs(getActiveUserId());

    let WORD_DATABASE = [];
    let MASTERY_BY_LIB = { [SYSTEM_LIBRARY_ID]: {} };
    let MASTERY_CONFIG = createDefaultWordMasteryConfig();
    let ACTIVE_LIB_ID = SYSTEM_LIBRARY_ID;
    let WRONG_BOOK = createEmptyWrongBook();

    let quizCountSetting = savedPrefs.count;
    let firstLetterHint = savedPrefs.firstLetterHint;
    let sessionAutoSpeak = getAutoSpeakDefault();
    let sessionRate = getSpeechRate();

    let activeQuizPool = [];
    let quizList = [];
    let sessionReviewLog = [];
    let roundTestedItems = [];
    let currentIndex = 0;
    let score = 0;
    let wrongCount = 0;
    let lives = 3;
    let answered = false;
    let isTransitioning = false;
    let currentCorrectAnswer = "";
    let currentFullSentence = "";
    let sessionSettled = false;

    const persistPrefs = () => saveClozePrefs(getActiveUserId(), { count: quizCountSetting, firstLetterHint });

    container.innerHTML = `
      <div class="space-y-4 pb-10 animate-fade-in">
        <div class="academy-card p-4 flex flex-wrap items-center justify-between gap-3">
          <button type="button" id="cloze-back-btn" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 border border-[#CFD9E7] text-xs font-bold text-indigoInk transition cursor-pointer">
            <i class="fa-solid fa-arrow-left mr-1"></i> 返回測驗大廳
          </button>
          <div class="font-serif font-black text-base text-indigoInk" id="cloze-status-title">
            <i class="fa-solid fa-pen-nib text-gilded mr-1.5"></i>智慧克漏字拼寫・連線中...
          </div>
          <div class="flex items-center gap-2 text-xs font-bold">
            <span id="cloze-lives-container" class="hidden text-base tracking-widest">❤️❤️❤️</span>
            <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-jade border border-emerald-200">✓ <span id="cloze-stat-correct">0</span></span>
            <span class="px-2.5 py-1 rounded-lg bg-rose-50 text-cinnabar border border-rose-200">✗ <span id="cloze-stat-wrong">0</span></span>
          </div>
        </div>

        <div class="academy-card p-5 sm:p-7 space-y-6">
          <div id="cloze-config-panel" class="space-y-5">
            <div class="pb-3 border-b border-[#E9EFF6]">
              <h2 class="font-serif text-xl font-black text-indigoInk">智慧克漏字拼寫設定</h2>
              <p class="text-xs sm:text-sm text-mutedText mt-0.5">依上下文、中文翻譯與聽音提示拼出正確單字，徹底強化拼字記憶</p>
            </div>

            <div id="cloze-trial-banner" class="hidden flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
              <span><i class="fa-solid fa-lock text-amber-600 mr-1"></i>試用版開放前 50 個單字拼寫練習，輸入序號可解鎖全部題庫</span>
              <button type="button" id="cloze-upgrade-btn" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black shrink-0 cursor-pointer">輸入序號</button>
            </div>

            <div class="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div class="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <label for="cloze-library-select" class="text-xs sm:text-sm font-black text-indigoInk shrink-0">
                    <i class="fa-solid fa-layer-group text-cinnabar mr-1"></i>出題題庫：
                  </label>
                  <select id="cloze-library-select" class="flex-1 min-w-[200px] max-w-md bg-white border border-indigo-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer"></select>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span id="cloze-lib-info" class="font-mono text-[11px] font-bold text-indigoInk bg-white px-2.5 py-1 rounded-lg border border-indigo-200">載入中...</span>
                  <a href="#profile" class="text-xs font-black text-cinnabar hover:underline shrink-0">
                    <i class="fa-solid fa-sliders mr-0.5"></i>題庫設定
                  </a>
                </div>
              </div>
              <p id="cloze-lib-hint" class="text-[11px] text-indigoInk/80"></p>
            </div>

            <div>
              <label for="cloze-count-select" class="block text-xs font-black text-indigoInk mb-1.5">題數與挑戰模式</label>
              <select id="cloze-count-select" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-sm font-bold text-inkText cursor-pointer">
                <option value="10" ${quizCountSetting === "10" ? "selected" : ""}>10 題拼寫特訓</option>
                <option value="20" ${quizCountSetting === "20" ? "selected" : ""}>20 題挑戰</option>
                <option value="infinite" ${quizCountSetting === "infinite" ? "selected" : ""}>❤️ 無限題（三條命拼寫挑戰）</option>
                <option id="cloze-count-wrong-opt" value="wrong" ${quizCountSetting === "wrong" ? "selected" : ""}>📌 拼寫錯題複習（0 題）</option>
              </select>
            </div>

            <div class="space-y-2.5 p-3.5 rounded-xl bg-paperDark/60 border border-[#D8E0EB] text-xs font-bold text-inkText">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="cloze-first-letter-hint" ${firstLetterHint ? "checked" : ""} class="w-4 h-4 accent-indigoInk" />
                  <span>首字提醒（留白處顯示答案第一個字母）</span>
                </label>
                <span id="cloze-pool-badge" class="px-3 py-1 rounded-full bg-white border border-[#CFD9E7] text-indigoInk font-mono">可出題：--</span>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" id="cloze-auto-speak" ${sessionAutoSpeak ? "checked" : ""} class="w-4 h-4 accent-cinnabar" />
                  <span><i class="fa-solid fa-volume-high text-indigoInk mr-1"></i>本輪答後自動發音</span>
                </label>
                ${renderRateSelectHtml("cloze-config-rate", sessionRate)}
              </div>
            </div>

            <button type="button" id="cloze-start-btn" class="w-full py-3.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-base shadow transition cursor-pointer btn-storybook">
              <i class="fa-solid fa-play mr-1.5"></i>開始填空拼寫特訓
            </button>
          </div>

          <div id="cloze-quiz-panel" class="hidden space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
              <div class="flex flex-wrap items-center gap-2">
                <span id="cloze-progress-badge" class="px-3 py-1 rounded-full bg-gilded text-white text-xs font-black">第 1 / 10 題</span>
                <span id="cloze-lib-tag" class="px-2.5 py-1 rounded-full bg-paperDark text-indigoInk border border-[#CFD9E7] text-[11px] font-bold">--</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="cloze-quiz-speak-toggle" class="px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer"></button>
                ${renderRateSelectHtml("cloze-quiz-rate", sessionRate)}
              </div>
            </div>

            <div id="cloze-question-content" class="space-y-4 min-h-[210px]"></div>
            <div id="cloze-feedback-box" class="hidden p-4 rounded-2xl text-sm font-bold border"></div>
            <div class="flex justify-end gap-2 pt-1">
              <button type="button" id="cloze-btn-submit" class="w-full sm:w-auto px-8 py-3 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
                送出答案 (Enter)
              </button>
              <button type="button" id="cloze-btn-next" class="hidden w-full sm:w-auto px-8 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
                下一題 <i class="fa-solid fa-arrow-right ml-1"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#cloze-back-btn").onclick = () => {
      stopEnglishSpeech();
      window.location.hash = "lobby";
    };

    const statusTitle = container.querySelector("#cloze-status-title");
    const libSelect = container.querySelector("#cloze-library-select");
    const libInfoEl = container.querySelector("#cloze-lib-info");
    const libHintEl = container.querySelector("#cloze-lib-hint");
    const poolBadgeEl = container.querySelector("#cloze-pool-badge");
    const countSelect = container.querySelector("#cloze-count-select");
    const hintCb = container.querySelector("#cloze-first-letter-hint");
    const autoSpeakCb = container.querySelector("#cloze-auto-speak");
    const configRateSel = container.querySelector("#cloze-config-rate");
    const quizRateSel = container.querySelector("#cloze-quiz-rate");
    const quizSpeakToggleBtn = container.querySelector("#cloze-quiz-speak-toggle");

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
      container.querySelectorAll(".cloze-rate-speak-btn").forEach((btn) => {
        btn.setAttribute("data-speak-rate", String(sessionRate));
        const lbl = btn.querySelector(".rate-tag");
        if (lbl) lbl.textContent = formatRateLabel(sessionRate);
      });
    }

    syncSessionAudioControlsUI();

    configRateSel.onchange = () => {
      sessionRate = Number(configRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      speakEnglish("Spell the word.", { rate: sessionRate, userInitiated: true });
    };
    quizRateSel.onchange = () => {
      sessionRate = Number(quizRateSel.value) || 1.1;
      syncSessionAudioControlsUI();
      // 測驗中調整語速絕不唸出答案，避免洩題
      window.showToast?.(`本輪語速已調整為 ${formatRateLabel(sessionRate)}`, "info");
    };
    autoSpeakCb.onchange = () => { sessionAutoSpeak = autoSpeakCb.checked; syncSessionAudioControlsUI(); };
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
      const wrongCnt = getWrongPoolCount(WORD_DATABASE, WRONG_BOOK, POOL_SPELLING);
      const wrongOpt = container.querySelector("#cloze-count-wrong-opt");
      if (wrongOpt) wrongOpt.textContent = `📌 拼寫錯題複習（目前 ${wrongCnt} 題）`;

      const baseWords = libMeta.isSystem ? WORD_DATABASE : WORD_DATABASE.filter((w) => (libMeta.ids || []).includes(w._idKey));
      const summary = getMasterySummary(baseWords, libMap, libMeta.threshold);

      if (libInfoEl) libInfoEl.textContent = `門檻 ${libMeta.threshold} 次｜熟練 ${summary.masteredBankCount} / ${summary.total} 字`;
      if (libHintEl) {
        libHintEl.textContent = libMeta.isSystem
          ? "目前使用「全系統題庫」：從完整單字庫進行拼寫填空。"
          : `目前使用自訂題庫「${libMeta.name}」：只考本題庫收錄的 ${summary.total} 個單字拼寫，熟練進度獨立累計！`;
      }
      if (poolBadgeEl) {
        poolBadgeEl.textContent = countSelect.value === "wrong"
          ? `待複習拼寫錯題：${wrongCnt} 題`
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
    hintCb.onchange = () => { firstLetterHint = hintCb.checked; persistPrefs(); };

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
        container.querySelector("#cloze-trial-banner")?.classList.remove("hidden");
        const upBtn = container.querySelector("#cloze-upgrade-btn");
        if (upBtn) upBtn.onclick = () => openUpgradeGate();
        statusTitle.innerHTML = `<i class="fa-solid fa-pen-nib text-gilded mr-1.5"></i>智慧克漏字拼寫（試用 ${WORD_DATABASE.length} 字）`;
      } else {
        statusTitle.innerHTML = `<i class="fa-solid fa-pen-nib text-gilded mr-1.5"></i>智慧克漏字拼寫（共 ${WORD_DATABASE.length} 字）`;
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

    container.querySelector("#cloze-start-btn").onclick = async () => {
      if (WORD_DATABASE.length === 0) {
        window.showToast?.("題庫仍在載入中，請稍候！", "warn");
        return;
      }
      quizCountSetting = countSelect.value;
      firstLetterHint = hintCb.checked;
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
        const wrongWords = getWrongPoolWords(WORD_DATABASE, WRONG_BOOK, POOL_SPELLING, 10);
        if (wrongWords.length === 0) {
          window.showToast?.("目前沒有待複習的拼寫錯題！", "info");
          return;
        }
        activeQuizPool = wrongWords;
      } else {
        MASTERY_CONFIG = reconcileCustomLibraries(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG);
        const rawPool = buildQuizPool(WORD_DATABASE, MASTERY_BY_LIB, MASTERY_CONFIG, { libraryId: ACTIVE_LIB_ID, excludeMastered: true });
        const extCount = rawPool.filter((it) => it.isExternal).length;
        activeQuizPool = rawPool.filter((it) => !it.isExternal);
        if (activeQuizPool.length === 0) {
          const libMeta = getCurrentLibMeta();
          window.showToast?.(
            extCount > 0
              ? `「${libMeta.name}」目前皆為非 GEPT 擴充單字（無克漏字例句），請改用「單字學習／單字測驗／單字遊戲」練習！`
              : !libMeta.isSystem && (libMeta.ids || []).length === 0
                ? `自訂題庫「${libMeta.name}」目前還沒有單字，請先至個人資料加入單字！`
                : `「${libMeta.name}」內單字皆已納入熟練庫！`,
            "warn"
          );
          return;
        }
      }

      const startBtn = container.querySelector("#cloze-start-btn");
      startBtn.disabled = true;
      startBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1.5"></i>正在載入情境例句...`;

      if (store?.resetStreakPoints) await store.resetStreakPoints();

      score = 0;
      wrongCount = 0;
      lives = 3;
      currentIndex = 0;
      sessionSettled = false;
      sessionReviewLog = [];
      roundTestedItems = [];

      if (quizCountSetting === "wrong") {
        quizList = shuffleArray(activeQuizPool).slice(0, 10);
        container.querySelector("#cloze-lives-container").classList.add("hidden");
      } else if (quizCountSetting === "infinite") {
        quizList = shuffleArray(activeQuizPool);
        container.querySelector("#cloze-lives-container").classList.remove("hidden");
        updateLivesDisplay();
      } else {
        const limit = Math.min(parseInt(quizCountSetting, 10) || 10, activeQuizPool.length);
        quizList = shuffleArray(activeQuizPool).slice(0, limit);
        container.querySelector("#cloze-lives-container").classList.add("hidden");
      }

      await fetchSentencesOnDemand(db, quizList.slice(0, 15).map((w) => w._idKey));

      startBtn.disabled = false;
      startBtn.innerHTML = `<i class="fa-solid fa-play mr-1.5"></i>開始填空拼寫特訓`;

      container.querySelector("#cloze-config-panel").classList.add("hidden");
      container.querySelector("#cloze-quiz-panel").classList.remove("hidden");
      window.SoundFX?.playTap?.();
      renderQuestion();
    };

    function updateLivesDisplay() {
      container.querySelector("#cloze-lives-container").textContent = "❤️".repeat(lives) + "🖤".repeat(Math.max(0, 3 - lives));
    }

    async function renderQuestion() {
      answered = false;
      isTransitioning = false;
      stopEnglishSpeech();
      const q = quizList[currentIndex % quizList.length];
      if (!getCachedSentence(q._idKey)) {
        await fetchSentencesOnDemand(db, [q._idKey]);
      }

      const totalStr = quizCountSetting === "infinite" ? "∞" : quizList.length;
      const libMeta = getCurrentLibMeta();
      const libMap = getCurrentLibMap();
      const word = getWordText(q);
      const curCount = getCorrectCount(libMap[q._idKey]);

      container.querySelector("#cloze-stat-correct").textContent = score;
      container.querySelector("#cloze-stat-wrong").textContent = wrongCount;
      container.querySelector("#cloze-progress-badge").textContent = quizCountSetting === "infinite"
        ? `無限挑戰・第 ${currentIndex + 1} 題`
        : `第 ${currentIndex + 1} / ${totalStr} 題`;
      container.querySelector("#cloze-lib-tag").textContent = `${libMeta.name}・已對 ${curCount}/${libMeta.threshold} 次`;
      container.querySelector("#cloze-btn-submit").classList.remove("hidden");
      container.querySelector("#cloze-btn-next").classList.add("hidden");
      container.querySelector("#cloze-feedback-box").classList.add("hidden");

      const cachedSens = getCachedSentence(q._idKey) || {};
      const availableSentences = [];
      for (let i = 1; i <= 5; i++) {
        const sText = cachedSens[`sen${i}`];
        const sZh = cachedSens[`sen_zh${i}`];
        if (sText && String(sText).trim()) {
          availableSentences.push({ sentence: String(sText).trim(), zh: String(sZh || "").trim() });
        }
      }

      const selectedSen = availableSentences.length > 0
        ? availableSentences[Math.floor(Math.random() * availableSentences.length)]
        : { sentence: `Always practice (${word}) in your daily life.`, zh: `在日常生活中隨時練習 ${word}。` };

      const match = selectedSen.sentence.match(/\(([^)]+)\)/);
      currentCorrectAnswer = (match ? match[1] : word).trim();
      currentFullSentence = selectedSen.sentence.replace(/\(([^)]+)\)/g, "$1");

      let blankDisplay = "_____";
      if (firstLetterHint && currentCorrectAnswer) {
        const firstChar = currentCorrectAnswer.charAt(0);
        const restUnderscores = "_".repeat(Math.max(3, currentCorrectAnswer.length - 1));
        blankDisplay = currentCorrectAnswer.length <= 1 ? firstChar : `${firstChar}${restUnderscores}`;
      }
      const maskedSentence = selectedSen.sentence.replace(
        /\([^)]+\)/,
        `<span class="inline-block px-3 py-0.5 mx-1 rounded-lg bg-amber-100 border-b-2 border-cinnabar text-cinnabar font-mono font-black">${escapeHtml(blankDisplay)}</span>`
      );
      const inputPlaceholder = firstLetterHint && currentCorrectAnswer
        ? `請輸入完整單字（首字提示：${currentCorrectAnswer.charAt(0)}）...`
        : "請在此輸入正確的英文單字...";

      const rateText = formatRateLabel(sessionRate);
      const slowText = formatRateLabel(SLOW_SPEECH_RATE);

      const qContainer = container.querySelector("#cloze-question-content");
      qContainer.innerHTML = `
        <div class="p-5 sm:p-6 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-bold text-indigoInk/80 flex items-center gap-1.5">
              <i class="fa-solid fa-lightbulb text-amber-500"></i>
              <span>中文提示：${escapeHtml(selectedSen.zh || getWordZh(q))}</span>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" class="speak-btn cloze-rate-speak-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentCorrectAnswer)}" data-speak-rate="${sessionRate}">
                <i class="fa-solid fa-volume-high"></i>
                <span>聽單字 (<span class="rate-tag">${rateText}</span>)</span>
              </button>
              <button type="button" class="speak-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentCorrectAnswer)}" data-speak-rate="${SLOW_SPEECH_RATE}">
                <i class="fa-solid fa-ear-listen"></i>
                <span>慢速 (${slowText})</span>
              </button>
            </div>
          </div>
          <div id="cloze-sentence-box" class="text-lg sm:text-xl font-bold text-indigoInk leading-relaxed tracking-wide">
            ${maskedSentence}
          </div>
          <div id="cloze-reveal-speak" class="hidden pt-1 flex flex-wrap items-center gap-2">
            <button type="button" class="speak-btn cloze-rate-speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentFullSentence)}" data-speak-rate="${sessionRate}">
              <i class="fa-solid fa-volume-high"></i>
              <span>朗讀完整例句 (<span class="rate-tag">${rateText}</span>)</span>
            </button>
            <button type="button" class="speak-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(currentFullSentence)}" data-speak-rate="${SLOW_SPEECH_RATE}">
              <i class="fa-solid fa-ear-listen"></i>
              <span>慢速 (${slowText})</span>
            </button>
          </div>
        </div>

        <div class="pt-1">
          <input
            type="text"
            id="cloze-user-input"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="${escapeHtml(inputPlaceholder)}"
            class="w-full px-4 py-3.5 border-2 border-[#CFD9E7] rounded-2xl font-bold text-lg bg-white text-indigoInk focus:outline-none focus:border-cinnabar shadow-inner"
          />
        </div>
      `;

      const inputElem = container.querySelector("#cloze-user-input");
      inputElem.focus();
      inputElem.onkeydown = (e) => {
        if (e.key !== "Enter" || e.repeat) return;
        e.preventDefault();
        if (!answered) {
          submitAnswerLogic();
        } else if (!isTransitioning && !container.querySelector("#cloze-btn-next")?.classList.contains("hidden")) {
          isTransitioning = true;
          nextQuestionFlow();
        }
      };
    }

    async function submitAnswerLogic() {
      if (answered) return;
      const inputElem = container.querySelector("#cloze-user-input");
      const userVal = String(inputElem?.value || "").trim().toLowerCase();
      if (!userVal) {
        window.showToast?.("請先輸入英文單字！", "warn");
        inputElem?.focus();
        return;
      }

      answered = true;
      inputElem.readOnly = true;
      container.querySelector("#cloze-btn-submit").classList.add("hidden");

      const q = quizList[currentIndex % quizList.length];
      const word = getWordText(q);
      const zh = getWordZh(q);
      const isCorrect = userVal === currentCorrectAnswer.toLowerCase();

      const senBox = container.querySelector("#cloze-sentence-box");
      if (senBox) {
        senBox.innerHTML = escapeHtml(currentFullSentence).replace(
          new RegExp(`(${currentCorrectAnswer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"),
          `<span class="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 font-black">$1</span>`
        );
      }
      container.querySelector("#cloze-reveal-speak")?.classList.remove("hidden");
      if (sessionAutoSpeak) {
        setTimeout(() => speakEnglish(currentFullSentence, { rate: sessionRate, userInitiated: false }), 200);
      }

      if (isCorrect) {
        score++;
        window.SoundFX?.playCorrect?.();
        inputElem.classList.add("border-jade", "bg-emerald-50", "text-emerald-900");
      } else {
        wrongCount++;
        window.SoundFX?.playWrong?.();
        inputElem.classList.add("border-cinnabar", "bg-rose-50", "text-rose-900");
        if (quizCountSetting === "infinite") {
          lives = Math.max(0, lives - 1);
          updateLivesDisplay();
        }
      }

      container.querySelector("#cloze-stat-correct").textContent = score;
      container.querySelector("#cloze-stat-wrong").textContent = wrongCount;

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
          await recordWrongWord(getActiveUserId(), db, POOL_SPELLING, q._idKey, WRONG_BOOK);
        }
      }

      const feedback = container.querySelector("#cloze-feedback-box");
      feedback.classList.remove("hidden");
      const progressNote = attemptRes ? `（本題庫熟練 ${Math.min(attemptRes.nextStatus, attemptRes.threshold)}/${attemptRes.threshold}）` : "";
      const detailBtnHtml = renderWordDetailBtnHtml(q._idKey, { word, label: "詳解", size: "xs" });
      if (isCorrect) {
        feedback.className = "p-4 rounded-2xl text-sm font-bold border bg-emerald-50 border-emerald-300 text-emerald-900 flex flex-wrap items-center justify-between gap-2";
        feedback.innerHTML = `<span><i class="fa-solid fa-circle-check text-jade mr-1.5"></i>拼寫完全正確！<strong>${escapeHtml(currentCorrectAnswer)}</strong>（${escapeHtml(zh)}）<span class="text-xs font-normal text-emerald-700">${progressNote}</span></span>${detailBtnHtml}`;
      } else {
        feedback.className = "p-4 rounded-2xl text-sm font-bold border bg-rose-50 border-rose-300 text-rose-950 flex flex-wrap items-center justify-between gap-2";
        feedback.innerHTML = `<span><i class="fa-solid fa-circle-xmark text-cinnabar mr-1.5"></i>正確拼法為 <strong class="font-mono text-base underline">${escapeHtml(currentCorrectAnswer)}</strong>（${escapeHtml(zh)}）<span class="text-xs font-normal text-rose-700">${progressNote}</span></span>${detailBtnHtml}`;
      }

      const nextBtn = container.querySelector("#cloze-btn-next");
      if (quizCountSetting === "infinite" && lives <= 0) nextBtn.innerHTML = `查看挑戰結算 <i class="fa-solid fa-flag-checkered ml-1"></i>`;
      else if (quizCountSetting !== "infinite" && currentIndex + 1 >= quizList.length) nextBtn.innerHTML = `完成測驗並看彙整 <i class="fa-solid fa-trophy ml-1"></i>`;
      else nextBtn.innerHTML = `下一題 (Enter) <i class="fa-solid fa-arrow-right ml-1"></i>`;
      nextBtn.classList.remove("hidden");
    }

    async function settleSession() {
      if (sessionSettled) return 0;
      sessionSettled = true;
      const isHeartsMode = quizCountSetting === "infinite";
      const fallbackPoints = store?.calcPracticePoints
        ? store.calcPracticePoints("cloze", score, { isHeartsMode })
        : score * 5;
      let earnedPoints = fallbackPoints;
      try {
        if (typeof window.recordPracticeResult === "function") {
          const res = await window.recordPracticeResult("cloze", { correctCount: score, isHeartsMode });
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
        console.error("克漏字同步失敗:", err);
      }
      return earnedPoints;
    }

    async function finishSessionFlow() {
      stopEnglishSpeech();
      if (quizCountSetting === "wrong" && sessionReviewLog.length > 0) {
        const decisions = await showWrongReviewModal({ poolLabel: "拼寫錯題複習", items: sessionReviewLog });
        await batchApplyWrongReview(getActiveUserId(), db, POOL_SPELLING, decisions, WRONG_BOOK);
      }

      const earnedPoints = await settleSession();
      const libMeta = getCurrentLibMeta();

      await showQuizResultModal({
        unitName: "智慧克漏字拼寫",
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
          container.querySelector("#cloze-quiz-panel").classList.add("hidden");
          container.querySelector("#cloze-config-panel").classList.remove("hidden");
          renderLibrarySelector();
        },
        onSecondary: () => { window.location.hash = "lobby"; }
      });
    }

    async function nextQuestionFlow() {
      if (quizCountSetting === "infinite" && lives <= 0) {
        await finishSessionFlow();
        return;
      }
      currentIndex++;
      if (quizCountSetting !== "infinite" && currentIndex >= quizList.length) {
        await finishSessionFlow();
        return;
      }
      if (quizCountSetting === "infinite" && currentIndex >= quizList.length) {
        quizList = quizList.concat(shuffleArray(activeQuizPool));
      }
      fetchSentencesOnDemand(db, quizList.slice(currentIndex, currentIndex + 5).map((w) => w._idKey));
      renderQuestion();
    }

    container.querySelector("#cloze-btn-submit").onclick = submitAnswerLogic;
    container.querySelector("#cloze-btn-next").onclick = nextQuestionFlow;
  },

  destroy: function () {
    stopEnglishSpeech();
  }
};

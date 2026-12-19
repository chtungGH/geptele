// modules/games/script.js
// GEPT Oxford Club — 單字遊戲工坊（首發：英文縱橫填字 Crossword ＋ 預留其他英文小遊戲空位）

import {
  getFirebaseDb,
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  getSpeechRate,
  formatRateLabel,
  SLOW_SPEECH_RATE,
  renderRateSelectHtml,
  renderSpeakBtnHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import { getAccessLimits } from "../../assets/js/accessGate.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  loadSharedWordBank,
  loadWordMasteryState,
  listQuizLibraryOptions,
  getLibraryMeta,
  reconcileCustomLibraries,
  getWordText,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";
import {
  CROSSWORD_PRESETS,
  filterCrosswordEligibleWords,
  generateCrosswordPuzzle
} from "../../assets/js/crosswordEngine.js?v=20261212a";
import { launchBoggleGame } from "./boggleView.js?v=20261219a";
import { launchWordSearchGame } from "./wordSearchView.js?v=20261219a";
import { launchWordMatchGame } from "./wordMatchView.js?v=20261219a";

export default {
  id: "games",
  _keydownHandler: null,
  _activeSubgameCleanup: null,

  destroy: function () {
    stopEnglishSpeech();
    if (this._keydownHandler) {
      document.removeEventListener("keydown", this._keydownHandler);
      this._keydownHandler = null;
    }
    if (typeof this._activeSubgameCleanup === "function") {
      try { this._activeSubgameCleanup(); } catch {}
      this._activeSubgameCleanup = null;
    }
  },

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const accessLimits = getAccessLimits();

    const getActiveUserId = () =>
      String(store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST").trim().toUpperCase();

    let fullBank = [];
    let masteryByLib = {};
    let masteryConfig = null;
    let selectedLibId = SYSTEM_LIBRARY_ID;
    let sessionRate = getSpeechRate();

    const removeKeyListener = () => {
      if (this._keydownHandler) {
        document.removeEventListener("keydown", this._keydownHandler);
        this._keydownHandler = null;
      }
    };

    container.innerHTML = `
      <div class="space-y-6 animate-fade-in">
        <!-- 英倫牛津風：單字遊戲 Hero Banner -->
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-lobby.jpg" alt="GEPT 單字遊戲工坊插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-6 sm:px-9 sm:py-7 max-w-2xl">
            <div class="flex items-center gap-2 mb-2.5">
              <span class="seal-stamp text-xs px-2.5 py-0.5">單字遊戲工坊</span>
              <span class="text-xs font-bold text-mutedText">邊玩邊拼記單字・通關再拿積點抽卡牌</span>
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              GEPT 英文單字遊戲
            </h1>
            <p class="ui-desc text-mutedText mt-2 max-w-lg leading-relaxed">
              四大經典英文單字遊戲全面開放！「縱橫填字（Crossword）」、「字母尋字（Boggle）」、「字海尋寶（Word Search）」與「單字配對（Word Match）」邊玩邊背單字拿積點！
            </p>
          </div>
        </section>

        <!-- 遊戲大廳選單 -->
        <div id="g-game-menu" class="space-y-4">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            <!-- 遊戲 1：英文縱橫填字（Crossword） -->
            <div class="academy-card academy-card-hover p-5 sm:p-6 flex flex-col justify-between border-t-4 border-t-indigoInk">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-11 h-11 rounded-xl bg-indigo-50 text-indigoInk border border-indigo-200 flex items-center justify-center text-xl">
                    <i class="fa-solid fa-border-all"></i>
                  </span>
                  <span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-[11px] font-black">
                    <i class="fa-solid fa-sparkles mr-1"></i>已開放遊玩
                  </span>
                </div>
                <h2 class="font-serif text-lg sm:text-xl font-black text-indigoInk">英文縱橫填字（Crossword）</h2>
                <p class="ui-desc text-mutedText mt-1.5 leading-relaxed">
                  依中文提示在縱橫交錯的字母盤面上拼出 GEPT 核心單字！支援點選字母塊或鍵盤輸入，隨時可聽發音提示與查看詳解。
                </p>
              </div>

              <div class="mt-5 space-y-2.5">
                <select id="g-cw-lib-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
                  <option value="system">📚 載入題庫中...</option>
                </select>
                <div class="grid grid-cols-3 gap-2">
                  <button type="button" data-cw-preset="easy" class="g-start-cw py-2.5 px-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    9×9 入門<br><span class="text-[11px] text-emerald-100 font-bold">+15 pts</span>
                  </button>
                  <button type="button" data-cw-preset="medium" class="g-start-cw py-2.5 px-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    11×11 標準<br><span class="text-[11px] text-amber-200 font-bold">+25 pts</span>
                  </button>
                  <button type="button" data-cw-preset="hard" class="g-start-cw py-2.5 px-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    13×13 大師<br><span class="text-[11px] text-amber-100 font-bold">+40 pts</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- 遊戲 2：字母尋字（Boggle 3×3 / 4×4） -->
            <div class="academy-card academy-card-hover p-5 sm:p-6 flex flex-col justify-between border-t-4 border-t-cinnabar">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-11 h-11 rounded-xl bg-rose-50 text-cinnabar border border-rose-200 flex items-center justify-center text-xl">
                    <i class="fa-solid fa-table-cells"></i>
                  </span>
                  <span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-[11px] font-black">
                    <i class="fa-solid fa-sparkles mr-1"></i>已開放遊玩
                  </span>
                </div>
                <h2 class="font-serif text-lg sm:text-xl font-black text-indigoInk">字母尋字（Boggle）</h2>
                <p class="ui-desc text-mutedText mt-1.5 leading-relaxed">
                  支援 <strong>3×3 入門</strong>與 <strong>4×4 標準</strong>八方向自由找字！拖曳、點選或直接打字挖出 3～7+ 字母單字衝高分，支援 90° 旋轉與圓環進度。
                </p>
              </div>
              <div class="mt-5 space-y-2.5">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select id="g-bg-size-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3 py-2.5 text-xs sm:text-sm font-black text-indigoInk cursor-pointer">
                    <option value="3">3×3 入門盤（輕鬆上手）</option>
                    <option value="4" selected>4×4 標準盤（經典挑戰）</option>
                  </select>
                  <select id="g-bg-lib-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3 py-2.5 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
                    <option value="system">📚 載入題庫中...</option>
                  </select>
                </div>
                <div class="grid grid-cols-3 gap-2">
                  <button type="button" data-bg-mode="120" class="g-start-boggle py-2.5 px-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    ⏱️ 限時 2 分<br><span class="text-[11px] text-rose-100 font-bold">經典衝分</span>
                  </button>
                  <button type="button" data-bg-mode="180" class="g-start-boggle py-2.5 px-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    ⏱️ 限時 3 分<br><span class="text-[11px] text-amber-200 font-bold">深度挖字</span>
                  </button>
                  <button type="button" data-bg-mode="0" class="g-start-boggle py-2.5 px-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    ♾️ 不限時<br><span class="text-[11px] text-emerald-100 font-bold">自由探索</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- 遊戲 3：字海尋寶（Word Search） -->
            <div class="academy-card academy-card-hover p-5 sm:p-6 flex flex-col justify-between border-t-4 border-t-jade">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-11 h-11 rounded-xl bg-emerald-50 text-jade border border-emerald-200 flex items-center justify-center text-xl">
                    <i class="fa-solid fa-magnifying-glass"></i>
                  </span>
                  <span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-[11px] font-black">
                    <i class="fa-solid fa-sparkles mr-1"></i>已開放遊玩
                  </span>
                </div>
                <h2 class="font-serif text-lg sm:text-xl font-black text-indigoInk">字海尋寶（Word Search）</h2>
                <p class="ui-desc text-mutedText mt-1.5 leading-relaxed">
                  在英文字母海中用彩色螢光筆直線劃出目標 GEPT 單字！支援「看英文找字」與「看中文找英文」雙模式，還可一鍵列印 A4 紙本學習單！
                </p>
              </div>
              <div class="mt-5 space-y-2.5">
                <select id="g-ws-lib-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
                  <option value="system">📚 載入題庫中...</option>
                </select>
                <div class="grid grid-cols-3 gap-2">
                  <button type="button" data-ws-preset="easy" class="g-start-ws py-2.5 px-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    9×9 入門<br><span class="text-[11px] text-emerald-100 font-bold">+15 pts</span>
                  </button>
                  <button type="button" data-ws-preset="medium" class="g-start-ws py-2.5 px-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    11×11 標準<br><span class="text-[11px] text-amber-200 font-bold">+25 pts</span>
                  </button>
                  <button type="button" data-ws-preset="hard" class="g-start-ws py-2.5 px-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    13×13 大師<br><span class="text-[11px] text-amber-100 font-bold">+40 pts</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- 遊戲 4：單字配對消消樂（Word Match：中英快配／聽音配對／記憶翻牌） -->
            <div class="academy-card academy-card-hover p-5 sm:p-6 flex flex-col justify-between border-t-4 border-t-gilded">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-11 h-11 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-xl">
                    <i class="fa-solid fa-puzzle-piece"></i>
                  </span>
                  <span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-[11px] font-black">
                    <i class="fa-solid fa-sparkles mr-1"></i>已開放遊玩
                  </span>
                </div>
                <h2 class="font-serif text-lg sm:text-xl font-black text-indigoInk">單字配對消消樂（Word Match）</h2>
                <p class="ui-desc text-mutedText mt-1.5 leading-relaxed">
                  支援<strong>中英快配</strong>、<strong>聽音辨字配對</strong>與<strong>記憶翻牌</strong>三大玩法！連續配對累積 Combo 連擊，全清整桌即可看詳解並領積點！
                </p>
              </div>
              <div class="mt-5 space-y-2.5">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select id="g-wm-size-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3 py-2.5 text-xs sm:text-sm font-black text-indigoInk cursor-pointer">
                    <option value="6" selected>6 組（12 張・+15 pts）</option>
                    <option value="8">8 組（16 張・+25 pts）</option>
                    <option value="10">10 組（20 張・+35 pts）</option>
                  </select>
                  <select id="g-wm-lib-sel" class="w-full bg-paper border border-[#CFD9E7] rounded-xl px-3 py-2.5 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
                    <option value="system">📚 載入題庫中...</option>
                  </select>
                </div>
                <div class="grid grid-cols-3 gap-2">
                  <button type="button" data-wm-mode="en-zh" class="g-start-wm py-2.5 px-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    👀 中英快配<br><span class="text-[11px] text-amber-200 font-bold">連擊消除</span>
                  </button>
                  <button type="button" data-wm-mode="audio-zh" class="g-start-wm py-2.5 px-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    🔊 聽音配對<br><span class="text-[11px] text-rose-100 font-bold">聽力特訓</span>
                  </button>
                  <button type="button" data-wm-mode="memory" class="g-start-wm py-2.5 px-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer leading-snug btn-storybook">
                    🃏 記憶翻牌<br><span class="text-[11px] text-emerald-100 font-bold">翻牌記位</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Crossword 遊戲進行舞台 -->
        <div id="g-game-stage" class="hidden academy-card p-4 sm:p-6 space-y-5"></div>
      </div>
    `;

    const menuEl = container.querySelector("#g-game-menu");
    const stageEl = container.querySelector("#g-game-stage");
    const libSel = container.querySelector("#g-cw-lib-sel");
    const bgLibSel = container.querySelector("#g-bg-lib-sel");
    const wsLibSel = container.querySelector("#g-ws-lib-sel");
    const wmLibSel = container.querySelector("#g-wm-lib-sel");

    try {
      const [words, mState] = await Promise.all([
        loadSharedWordBank(db, { trialOnly: accessLimits.isTrial, limit: accessLimits.wordLimit }),
        loadWordMasteryState(getActiveUserId(), db)
      ]);
      fullBank = words;
      masteryByLib = mState.masteryByLibrary;
      masteryConfig = reconcileCustomLibraries(fullBank, masteryByLib, mState.config);
      selectedLibId = masteryConfig.selectedQuizLibraryId || SYSTEM_LIBRARY_ID;
    } catch (err) {
      window.showToast?.(`載入題庫失敗：${err.message}`, "error");
    }

    const renderLibSelectOptions = (selectEl) => {
      if (!selectEl || !masteryConfig) return;
      const opts = listQuizLibraryOptions(masteryConfig, fullBank.length);
      selectEl.innerHTML = opts.map((opt) => {
        const prefix = opt.isSystem ? "📚 " : "📝 ";
        return `<option value="${escapeHtml(opt.id)}" ${opt.id === selectedLibId ? "selected" : ""}>${prefix}${escapeHtml(opt.name)}（${opt.count} 字）</option>`;
      }).join("");
    };
    const syncAllLibSelects = (nextId) => {
      selectedLibId = nextId || SYSTEM_LIBRARY_ID;
      if (libSel) libSel.value = selectedLibId;
      if (bgLibSel) bgLibSel.value = selectedLibId;
      if (wsLibSel) wsLibSel.value = selectedLibId;
      if (wmLibSel) wmLibSel.value = selectedLibId;
    };

    renderLibSelectOptions(libSel);
    renderLibSelectOptions(bgLibSel);
    renderLibSelectOptions(wsLibSel);
    renderLibSelectOptions(wmLibSel);
    if (libSel) libSel.onchange = () => syncAllLibSelects(libSel.value);
    if (bgLibSel) bgLibSel.onchange = () => syncAllLibSelects(bgLibSel.value);
    if (wsLibSel) wsLibSel.onchange = () => syncAllLibSelects(wsLibSel.value);
    if (wmLibSel) wmLibSel.onchange = () => syncAllLibSelects(wmLibSel.value);

    const getSourceWordsForLib = (libId) => {
      if (!masteryConfig || libId === SYSTEM_LIBRARY_ID) return fullBank;
      const meta = getLibraryMeta(masteryConfig, libId);
      if (meta.isSystem) return fullBank;
      const set = new Set(meta.ids || []);
      const subset = fullBank.filter((w) => set.has(w._idKey));
      if (filterCrosswordEligibleWords(subset).length < 5) {
        window.showToast?.(`自訂題庫「${meta.name}」符合拼字的單字較少，已自動混合全系統題庫補足盤面！`, "info");
        return [...subset, ...fullBank];
      }
      return subset;
    };

    const startCrossword = (presetKey = "easy") => {
      let currentPresetKey = CROSSWORD_PRESETS[presetKey] ? presetKey : "easy";
      let inputMode = "tiles"; // "tiles" | "type"
      let puzzle = null;
      let selectedPos = null;
      let activeDir = "H";
      let hintsUsed = 0;
      let revealedAll = false;
      let rewardGranted = false;
      let lastEarnedPoints = 0;
      let hintPenaltyNoPoints = false;

      const getWordCells = (w) => {
        const out = [];
        for (let i = 0; i < w.upper.length; i++) {
          const rr = w.dir === "H" ? w.r : w.r + i;
          const cc = w.dir === "H" ? w.c + i : w.c;
          const cell = puzzle.grid[rr]?.[cc];
          if (cell) out.push(cell);
        }
        return out;
      };

      const getActiveWord = () => {
        if (!puzzle || !selectedPos) return null;
        const cell = puzzle.grid[selectedPos.r]?.[selectedPos.c];
        if (!cell) return null;
        if (activeDir === "H" && cell.acrossId !== null) return puzzle.placed[cell.acrossId];
        if (activeDir === "V" && cell.downId !== null) return puzzle.placed[cell.downId];
        if (cell.acrossId !== null) return puzzle.placed[cell.acrossId];
        if (cell.downId !== null) return puzzle.placed[cell.downId];
        return null;
      };

      const findFirstBlank = () => {
        if (!puzzle) return null;
        for (const w of puzzle.placed) {
          for (const cell of getWordCells(w)) {
            if (!cell.locked && !cell.userChar) return { r: cell.r, c: cell.c, dir: w.dir };
          }
        }
        return null;
      };

      const findNextBlank = () => {
        const activeWord = getActiveWord();
        if (activeWord && selectedPos) {
          const cells = getWordCells(activeWord);
          const curIdx = cells.findIndex((c) => c.r === selectedPos.r && c.c === selectedPos.c);
          for (let i = curIdx + 1; i < cells.length; i++) {
            if (!cells[i].locked && !cells[i].userChar) return { r: cells[i].r, c: cells[i].c };
          }
          for (let i = 0; i < curIdx; i++) {
            if (!cells[i].locked && !cells[i].userChar) return { r: cells[i].r, c: cells[i].c };
          }
        }
        const fb = findFirstBlank();
        return fb ? { r: fb.r, c: fb.c } : null;
      };

      const clearCellChar = (cell) => {
        if (!cell || cell.locked) return;
        if (cell.tileId) {
          const t = puzzle.tiles.find((x) => x.id === cell.tileId);
          if (t) t.used = false;
        }
        cell.userChar = "";
        cell.tileId = null;
      };

      const evaluateWords = async () => {
        let newlySolvedWord = null;
        for (const w of puzzle.placed) {
          if (w.solved) continue;
          const cells = getWordCells(w);
          const ok = cells.every((c) => c.userChar === c.ch);
          if (ok) {
            w.solved = true;
            cells.forEach((c) => { c.locked = true; });
            newlySolvedWord = w;
          }
        }
        if (newlySolvedWord) {
          window.SoundFX?.playCorrect?.();
          speakEnglish(newlySolvedWord.word, { rate: sessionRate, userInitiated: false });
        }

        const allSolved = puzzle.placed.every((w) => w.solved);
        if (allSolved && !revealedAll && !rewardGranted) {
          rewardGranted = true;
          window.SoundFX?.playVictory?.();
          const hintLimit = puzzle.preset.hintLimit;
          if (hintsUsed > hintLimit) {
            hintPenaltyNoPoints = true;
            lastEarnedPoints = 0;
            window.showToast?.(`🎉 盤面完成！因使用提示 ${hintsUsed} 次（超過上限 ${hintLimit} 次），本局不計點數。`, "warn");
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
                }, "game:crossword");
              } else if (store?.updateProfile) {
                await store.updateProfile((p) => {
                  p.points = Number(p.points || 0) + lastEarnedPoints;
                  p.practiceStats = p.practiceStats || {};
                  p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
                }, "game:crossword");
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
                ? `🎉 ${puzzle.preset.label} 通關！本局實得 +${lastEarnedPoints} 積點（今日單字遊戲點數已達上限）`
                : `🎉 ${puzzle.preset.label} 通關！獲得 +${lastEarnedPoints} 積點！`,
              "success"
            );
          }
        }
      };

      const placeCharIntoSelected = async (rawCh, tileObj = null) => {
        if (!selectedPos || !puzzle || revealedAll) return;
        const ch = String(rawCh || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 1);
        if (!ch) return;
        const cell = puzzle.grid[selectedPos.r]?.[selectedPos.c];
        if (!cell || cell.locked) return;

        clearCellChar(cell);

        if (tileObj) {
          tileObj.used = true;
          cell.tileId = tileObj.id;
        } else {
          const matchTile = puzzle.tiles.find((t) => !t.used && t.ch === ch);
          if (matchTile) {
            matchTile.used = true;
            cell.tileId = matchTile.id;
          }
        }

        cell.userChar = ch;
        window.SoundFX?.playTap?.();
        await evaluateWords();

        const next = findNextBlank();
        if (next) {
          selectedPos = next;
          const nc = puzzle.grid[next.r][next.c];
          if (activeDir === "H" && nc.acrossId === null) activeDir = "V";
          if (activeDir === "V" && nc.downId === null) activeDir = "H";
        }
        renderStage();
      };

      const initPuzzle = () => {
        const source = getSourceWordsForLib(selectedLibId);
        puzzle = generateCrosswordPuzzle(source, currentPresetKey);
        if (!puzzle) {
          window.showToast?.("可用英文單字數量不足，無法產生縱橫盤面！", "warn");
          return false;
        }
        hintsUsed = 0;
        revealedAll = false;
        rewardGranted = false;
        lastEarnedPoints = 0;
        hintPenaltyNoPoints = false;
        const fb = findFirstBlank();
        selectedPos = fb ? { r: fb.r, c: fb.c } : null;
        activeDir = fb?.dir || "H";
        return true;
      };

      const bindGlobalKeyboard = () => {
        removeKeyListener();
        this._keydownHandler = async (e) => {
          if (!puzzle || revealedAll || stageEl.classList.contains("hidden")) return;
          if (document.getElementById("gept-word-detail-modal")) return;
          const tag = String(e.target?.tagName || "").toUpperCase();
          if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

          if (/^[a-zA-Z]$/.test(e.key)) {
            e.preventDefault();
            await placeCharIntoSelected(e.key.toUpperCase());
          } else if (e.key === "Backspace") {
            e.preventDefault();
            if (!selectedPos) return;
            const cell = puzzle.grid[selectedPos.r]?.[selectedPos.c];
            if (cell && !cell.locked && cell.userChar) {
              clearCellChar(cell);
              renderStage();
            } else {
              const aw = getActiveWord();
              if (aw) {
                const cells = getWordCells(aw);
                const idx = cells.findIndex((c) => c.r === selectedPos.r && c.c === selectedPos.c);
                for (let i = idx - 1; i >= 0; i--) {
                  if (!cells[i].locked) {
                    selectedPos = { r: cells[i].r, c: cells[i].c };
                    clearCellChar(cells[i]);
                    renderStage();
                    break;
                  }
                }
              }
            }
          } else if (e.key === " " || e.key === "Tab") {
            if (!selectedPos) return;
            const cell = puzzle.grid[selectedPos.r]?.[selectedPos.c];
            if (cell && cell.acrossId !== null && cell.downId !== null) {
              e.preventDefault();
              activeDir = activeDir === "H" ? "V" : "H";
              renderStage();
            }
          }
        };
        document.addEventListener("keydown", this._keydownHandler);
      };

      const renderStage = () => {
        const solvedCount = puzzle.placed.filter((w) => w.solved).length;
        const allDone = solvedCount === puzzle.placed.length || revealedAll;
        const activeWord = getActiveWord();
        const activeWordCellKeys = new Set(activeWord ? getWordCells(activeWord).map((c) => `${c.r}_${c.c}`) : []);

        const wrongCellKeys = new Set();
        puzzle.placed.forEach((w) => {
          if (w.solved) return;
          const cells = getWordCells(w);
          if (cells.every((c) => c.userChar) && cells.some((c) => c.userChar !== c.ch)) {
            cells.forEach((c) => {
              if (!c.locked && c.userChar !== c.ch) wrongCellKeys.add(`${c.r}_${c.c}`);
            });
          }
        });

        const activeCell = selectedPos ? puzzle.grid[selectedPos.r]?.[selectedPos.c] : null;
        const isIntersection = Boolean(activeCell && activeCell.acrossId !== null && activeCell.downId !== null);
        const cellFontCls = puzzle.size <= 9
          ? "text-base sm:text-xl"
          : puzzle.size <= 11
            ? "text-sm sm:text-base"
            : "text-xs sm:text-sm";

        const acrossWords = puzzle.placed.filter((w) => w.dir === "H").sort((a, b) => a.clueNum - b.clueNum);
        const downWords = puzzle.placed.filter((w) => w.dir === "V").sort((a, b) => a.clueNum - b.clueNum);

        stageEl.innerHTML = `
          <!-- 頂部控制列 -->
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
            <button type="button" id="cw-back" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
              ← 返回遊戲選單
            </button>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <select id="cw-size-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
                ${Object.values(CROSSWORD_PRESETS).map((p) => `<option value="${p.key}" ${p.key === currentPresetKey ? "selected" : ""}>${p.label} (+${p.points}pts)</option>`).join("")}
              </select>
              <select id="cw-stage-lib-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-bold text-indigoInk cursor-pointer max-w-[180px]"></select>
              ${renderRateSelectHtml("cw-rate-sel", sessionRate)}
              <button type="button" id="cw-toggle-input" class="px-3 py-1.5 rounded-xl border font-black cursor-pointer ${
                inputMode === "tiles" ? "bg-indigoInk text-white border-indigoInk" : "bg-amber-400 text-indigoInk border-amber-500"
              }">
                <i class="fa-solid ${inputMode === "tiles" ? "fa-cubes" : "fa-keyboard"} mr-1"></i>${inputMode === "tiles" ? "點字母塊" : "鍵盤輸入"}
              </button>
            </div>
            <div class="flex items-center gap-2">
              <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-xs font-black">
                完成 ${solvedCount} / ${puzzle.placed.length} 字
              </span>
            </div>
          </div>

          ${!allDone ? `
            <div class="grid grid-cols-1 lg:grid-cols-[minmax(320px,460px)_1fr] gap-5 items-start">
              <!-- 左側：英文縱橫格盤 -->
              <div class="mx-auto lg:mx-0 w-full max-w-[460px] p-2.5 rounded-2xl bg-paperDark border-2 border-[#CFD9E7] shadow-inner">
                <div class="grid gap-1" style="grid-template-columns: repeat(${puzzle.size}, minmax(0, 1fr));">
                  ${Array.from({ length: puzzle.size }, (_, r) =>
                    Array.from({ length: puzzle.size }, (_, c) => {
                      const cell = puzzle.grid[r][c];
                      if (!cell) {
                        return `<div class="aspect-square rounded-md bg-indigoInk/10"></div>`;
                      }
                      const key = `${r}_${c}`;
                      const isSel = selectedPos && selectedPos.r === r && selectedPos.c === c;
                      const inActive = activeWordCellKeys.has(key);
                      const isWrong = wrongCellKeys.has(key);
                      const isSolved = (cell.acrossId !== null && puzzle.placed[cell.acrossId].solved)
                        || (cell.downId !== null && puzzle.placed[cell.downId].solved);

                      let cls = "";
                      if (cell.revealed) cls = "bg-indigoLight border-indigoInk text-white";
                      else if (isSolved) cls = "bg-jade border-emerald-800 text-white";
                      else if (!cell.isBlank) cls = inActive ? "bg-amber-100 border-amber-400 text-indigoInk" : "bg-slate-200 border-slate-300 text-indigoInk";
                      else if (isSel) cls = "bg-indigoInk border-amber-400 text-white ring-2 ring-amber-400/80 scale-[1.04] z-10";
                      else if (isWrong) cls = "bg-rose-50 border-cinnabar text-cinnabar";
                      else if (inActive) cls = cell.userChar ? "bg-amber-50 border-indigoInk/60 text-indigoInk" : "bg-amber-50 border-amber-400 border-dashed text-amber-500";
                      else cls = cell.userChar ? "bg-white border-indigoInk/40 text-inkText" : "bg-white border-[#CFD9E7] border-dashed text-slate-300";

                      return `
                        <button type="button" data-cw-r="${r}" data-cw-c="${c}" class="relative aspect-square rounded-md sm:rounded-lg border-2 font-mono font-black flex items-center justify-center leading-none select-none cursor-pointer transition ${cellFontCls} ${cls}">
                          ${cell.clueNum ? `<span class="absolute top-0.5 left-0.5 text-[8px] sm:text-[9px] font-sans font-black leading-none opacity-75">${cell.clueNum}</span>` : ""}
                          <span>${escapeHtml(cell.userChar || "")}</span>
                        </button>
                      `;
                    }).join("")
                  ).join("")}
                </div>
              </div>

              <!-- 右側：當前線索＋字母塊／打字＋線索一覽 -->
              <div class="space-y-3.5 min-w-0">
                ${activeWord ? `
                  <div class="p-4 rounded-2xl bg-amber-50/85 border border-amber-200 space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="px-2.5 py-0.5 rounded-md bg-indigoInk text-white text-xs font-black">
                          #${activeWord.clueNum} ${activeWord.dir === "H" ? "橫向 Across" : "直向 Down"}
                        </span>
                        ${activeWord.pos ? `<span class="px-2 py-0.5 rounded bg-white border border-amber-300 text-[11px] font-mono font-bold text-indigoInk">${escapeHtml(activeWord.pos)}</span>` : ""}
                        <span class="text-xs font-black text-amber-900">${activeWord.upper.length} 個字母</span>
                      </div>
                      <div class="flex items-center gap-1.5">
                        <button type="button" class="speak-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-paperDark border border-amber-300 text-[11px] font-black text-indigoInk cursor-pointer" data-speak-en="${escapeHtml(activeWord.word)}" data-speak-rate="${sessionRate}" title="聽發音提示">
                          <i class="fa-solid fa-volume-high"></i> 聽發音提示
                        </button>
                        ${isIntersection ? `
                          <button type="button" id="cw-flip-dir" class="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-black hover:bg-amber-100 cursor-pointer">
                            <i class="fa-solid fa-arrows-up-down-left-right mr-1"></i>切${activeDir === "H" ? "直向" : "橫向"}
                          </button>
                        ` : ""}
                      </div>
                    </div>
                    <p class="text-sm sm:text-base font-black text-inkText leading-relaxed">${escapeHtml(activeWord.zh || "請拼出正確單字")}</p>
                  </div>
                ` : ""}

                <!-- 輸入區 -->
                <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
                  ${inputMode === "tiles" ? `
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <span class="text-xs font-black text-indigoInk"><i class="fa-solid fa-cubes mr-1 text-gilded"></i>候選字母塊（也可直接用鍵盤打 A–Z）</span>
                      <span class="text-[11px] text-mutedText font-bold">點空格再點字母填入</span>
                    </div>
                    <div class="flex flex-wrap gap-1.5">
                      ${puzzle.tiles.map((t) => `
                        <button type="button" data-cw-tile="${escapeHtml(t.id)}" ${t.used ? "disabled" : ""} class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border-2 font-mono text-base sm:text-lg font-black cursor-pointer transition ${
                          t.used
                            ? "bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed"
                            : "bg-white border-[#CFD9E7] hover:border-indigoInk text-indigoInk shadow-xs"
                        }">${escapeHtml(t.ch)}</button>
                      `).join("")}
                    </div>
                  ` : `
                    <div class="text-xs font-black text-indigoInk"><i class="fa-solid fa-keyboard mr-1 text-gilded"></i>鍵盤輸入模式（手機可點下方輸入框打字）</div>
                    <form id="cw-type-form" class="flex gap-2">
                      <input type="text" id="cw-type-input" maxlength="1" autocomplete="off" placeholder="輸入 1 個英文字母 (A-Z)" class="flex-1 px-3.5 py-2.5 rounded-xl bg-white border-2 border-indigoInk/40 focus:border-indigoInk focus:outline-none text-base font-mono font-black uppercase text-indigoInk" />
                      <button type="submit" class="px-5 py-2.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-xs sm:text-sm cursor-pointer">填入</button>
                    </form>
                  `}
                </div>

                <!-- 工具按鈕列 -->
                <div class="flex flex-wrap gap-2">
                  <button type="button" id="cw-clear-cell" class="px-3 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-xs font-bold text-indigoInk cursor-pointer">
                    <i class="fa-solid fa-eraser mr-1"></i>清除此格
                  </button>
                  <button type="button" id="cw-hint-char" class="px-3 py-2 rounded-xl border text-xs font-black cursor-pointer ${
                    hintsUsed > puzzle.preset.hintLimit ? "bg-rose-50 border-rose-300 text-cinnabar" : "bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950"
                  }">
                    <i class="fa-solid fa-lightbulb mr-1"></i>提示一格（已用 ${hintsUsed}/${puzzle.preset.hintLimit}）
                  </button>
                  <button type="button" id="cw-reveal-all" class="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-300 text-cinnabar text-xs font-black cursor-pointer">
                    <i class="fa-solid fa-eye mr-1"></i>顯示解答
                  </button>
                  <button type="button" id="cw-new-board" class="px-3 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs font-bold cursor-pointer">
                    <i class="fa-solid fa-shuffle mr-1"></i>換一盤新局
                  </button>
                </div>

                <!-- 線索總表（點擊跳至該單字） -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div class="p-3 rounded-xl bg-paper border border-[#D8E0EB] space-y-1.5">
                    <div class="text-[11px] font-black text-indigoInk uppercase">橫向 Across</div>
                    ${acrossWords.map((w) => `
                      <button type="button" data-jump-word="${w.id}" class="w-full text-left text-xs px-2 py-1 rounded-lg transition cursor-pointer flex items-start gap-1.5 ${
                        w.solved ? "bg-emerald-50 text-jade line-through" : activeWord?.id === w.id ? "bg-amber-100 text-indigoInk font-black" : "hover:bg-white text-inkText"
                      }">
                        <span class="font-mono font-black shrink-0">${w.clueNum}.</span>
                        <span class="truncate flex-1">${escapeHtml(w.zh)}</span>
                        <span class="text-[10px] text-mutedText shrink-0">(${w.upper.length})</span>
                      </button>
                    `).join("")}
                  </div>
                  <div class="p-3 rounded-xl bg-paper border border-[#D8E0EB] space-y-1.5">
                    <div class="text-[11px] font-black text-indigoInk uppercase">直向 Down</div>
                    ${downWords.map((w) => `
                      <button type="button" data-jump-word="${w.id}" class="w-full text-left text-xs px-2 py-1 rounded-lg transition cursor-pointer flex items-start gap-1.5 ${
                        w.solved ? "bg-emerald-50 text-jade line-through" : activeWord?.id === w.id ? "bg-amber-100 text-indigoInk font-black" : "hover:bg-white text-inkText"
                      }">
                        <span class="font-mono font-black shrink-0">${w.clueNum}.</span>
                        <span class="truncate flex-1">${escapeHtml(w.zh)}</span>
                        <span class="text-[10px] text-mutedText shrink-0">(${w.upper.length})</span>
                      </button>
                    `).join("")}
                  </div>
                </div>
              </div>
            </div>
          ` : `
            <!-- 通關／揭曉解答畫面 -->
            <div class="grid grid-cols-1 lg:grid-cols-[minmax(320px,460px)_1fr] gap-5 items-start">
              <div class="mx-auto lg:mx-0 w-full max-w-[460px] p-2.5 rounded-2xl bg-paperDark border-2 border-[#CFD9E7] shadow-inner">
                <div class="grid gap-1" style="grid-template-columns: repeat(${puzzle.size}, minmax(0, 1fr));">
                  ${Array.from({ length: puzzle.size }, (_, r) =>
                    Array.from({ length: puzzle.size }, (_, c) => {
                      const cell = puzzle.grid[r][c];
                      if (!cell) return `<div class="aspect-square rounded-md bg-indigoInk/10"></div>`;
                      const cls = cell.revealed ? "bg-indigoLight border-indigoInk text-white" : "bg-jade border-emerald-800 text-white";
                      return `<div class="aspect-square rounded-md sm:rounded-lg border-2 font-mono font-black flex items-center justify-center leading-none select-none ${cellFontCls} ${cls}">${escapeHtml(cell.ch)}</div>`;
                    }).join("")
                  ).join("")}
                </div>
              </div>

              <div class="p-4 sm:p-5 rounded-2xl ${revealedAll ? "bg-indigo-50/70 border-2 border-indigo-200" : "bg-emerald-50 border-2 border-emerald-300"} space-y-3.5 min-w-0">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 class="font-serif text-lg sm:text-xl font-black ${revealedAll ? "text-indigoInk" : "text-emerald-900"}">
                    ${revealedAll ? `📖 已揭曉本盤全部 ${puzzle.placed.length} 個單字` : `🎉 通關！完成全部 ${puzzle.placed.length} 個單字！`}
                  </h3>
                  ${!revealedAll ? (
                    hintPenaltyNoPoints
                      ? `<span class="px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-cinnabar text-xs font-black">提示超限・本局不計點</span>`
                      : `<span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-400 text-amber-950 text-xs font-black"><i class="fa-solid fa-coins text-amber-600 mr-1"></i>+${lastEarnedPoints} pts</span>`
                  ) : `<span class="text-xs font-bold text-mutedText">顯示解答本局不計點數</span>`}
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${puzzle.placed.map((w) => `
                    <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-[#D8E0EB]">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="font-black text-sm text-indigoInk">${escapeHtml(w.word)}</span>
                          ${w.pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(w.pos)}</span>` : ""}
                        </div>
                        <div class="text-[11px] text-mutedText truncate">${escapeHtml(w.zh)}</div>
                      </div>
                      <div class="flex items-center gap-1 shrink-0">
                        ${renderSpeakBtnHtml(w.word, { size: "xs", rate: sessionRate })}
                        ${renderWordDetailBtnHtml(w.item?._idKey, { word: w.word, label: "詳解", size: "xs" })}
                      </div>
                    </div>
                  `).join("")}
                </div>

                <div class="flex flex-wrap justify-end gap-2 pt-1">
                  <button type="button" id="cw-done-menu" class="px-4 py-2 rounded-xl bg-white border border-[#CFD9E7] hover:bg-paperDark text-indigoInk font-bold text-xs sm:text-sm cursor-pointer">回遊戲選單</button>
                  <button type="button" id="cw-done-next" class="px-6 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white font-black text-xs sm:text-sm shadow cursor-pointer btn-storybook">
                    <i class="fa-solid fa-rotate-right mr-1.5"></i>挑戰下一盤
                  </button>
                </div>
              </div>
            </div>
          `}
        `;

        const stageLibSel = stageEl.querySelector("#cw-stage-lib-sel");
        renderLibSelectOptions(stageLibSel);
        if (stageLibSel) {
          stageLibSel.onchange = () => {
            selectedLibId = stageLibSel.value || SYSTEM_LIBRARY_ID;
            if (libSel) libSel.value = selectedLibId;
            if (initPuzzle()) renderStage();
          };
        }

        stageEl.querySelector("#cw-back").onclick = () => {
          removeKeyListener();
          stopEnglishSpeech();
          stageEl.classList.add("hidden");
          menuEl.classList.remove("hidden");
        };

        stageEl.querySelector("#cw-size-sel").onchange = (e) => {
          currentPresetKey = e.target.value;
          if (initPuzzle()) renderStage();
        };

        const rateSel = stageEl.querySelector("#cw-rate-sel");
        if (rateSel) {
          rateSel.onchange = () => {
            sessionRate = Number(rateSel.value) || 1.1;
            window.showToast?.(`遊戲發音語速已調整為 ${formatRateLabel(sessionRate)}`, "info");
          };
        }

        stageEl.querySelector("#cw-toggle-input").onclick = () => {
          inputMode = inputMode === "tiles" ? "type" : "tiles";
          renderStage();
          if (inputMode === "type") stageEl.querySelector("#cw-type-input")?.focus();
        };

        stageEl.querySelectorAll("[data-cw-r]").forEach((btn) => {
          btn.onclick = () => {
            const r = Number(btn.getAttribute("data-cw-r"));
            const c = Number(btn.getAttribute("data-cw-c"));
            const cell = puzzle.grid[r]?.[c];
            if (!cell) return;
            if (selectedPos && selectedPos.r === r && selectedPos.c === c) {
              if (!cell.locked && cell.userChar) {
                clearCellChar(cell);
                renderStage();
                return;
              }
              if (cell.acrossId !== null && cell.downId !== null) {
                activeDir = activeDir === "H" ? "V" : "H";
              }
            } else {
              selectedPos = { r, c };
              if (activeDir === "H" && cell.acrossId === null) activeDir = "V";
              if (activeDir === "V" && cell.downId === null) activeDir = "H";
            }
            renderStage();
            if (inputMode === "type") stageEl.querySelector("#cw-type-input")?.focus();
          };
        });

        stageEl.querySelectorAll("[data-cw-tile]").forEach((btn) => {
          btn.onclick = () => {
            const tid = btn.getAttribute("data-cw-tile");
            const t = puzzle.tiles.find((x) => x.id === tid);
            if (!t || t.used) return;
            placeCharIntoSelected(t.ch, t);
          };
        });

        const typeForm = stageEl.querySelector("#cw-type-form");
        if (typeForm) {
          const inp = stageEl.querySelector("#cw-type-input");
          typeForm.onsubmit = (e) => {
            e.preventDefault();
            if (inp?.value) placeCharIntoSelected(inp.value);
          };
          if (inp) {
            inp.oninput = () => {
              const v = inp.value.replace(/[^a-zA-Z]/g, "");
              if (v.length >= 1) placeCharIntoSelected(v[0]);
            };
          }
        }

        const flipBtn = stageEl.querySelector("#cw-flip-dir");
        if (flipBtn) flipBtn.onclick = () => { activeDir = activeDir === "H" ? "V" : "H"; renderStage(); };

        const clearBtn = stageEl.querySelector("#cw-clear-cell");
        if (clearBtn) {
          clearBtn.onclick = () => {
            if (!selectedPos) return;
            clearCellChar(puzzle.grid[selectedPos.r]?.[selectedPos.c]);
            renderStage();
          };
        }

        const hintBtn = stageEl.querySelector("#cw-hint-char");
        if (hintBtn) {
          hintBtn.onclick = async () => {
            let target = selectedPos ? puzzle.grid[selectedPos.r]?.[selectedPos.c] : null;
            if (!target || target.locked || target.userChar === target.ch) {
              const fb = findFirstBlank();
              target = fb ? puzzle.grid[fb.r][fb.c] : null;
            }
            if (!target) return;
            selectedPos = { r: target.r, c: target.c };
            hintsUsed++;
            await placeCharIntoSelected(target.ch);
            target.locked = true;
            renderStage();
          };
        }

        const revealBtn = stageEl.querySelector("#cw-reveal-all");
        if (revealBtn) {
          revealBtn.onclick = () => {
            revealedAll = true;
            for (let r = 0; r < puzzle.size; r++) {
              for (let c = 0; c < puzzle.size; c++) {
                const cell = puzzle.grid[r][c];
                if (!cell) continue;
                if (cell.userChar !== cell.ch) cell.revealed = true;
                cell.userChar = cell.ch;
                cell.locked = true;
              }
            }
            renderStage();
          };
        }

        const newBoardBtn = stageEl.querySelector("#cw-new-board");
        if (newBoardBtn) newBoardBtn.onclick = () => { if (initPuzzle()) renderStage(); };

        stageEl.querySelectorAll("[data-jump-word]").forEach((btn) => {
          btn.onclick = () => {
            const wId = Number(btn.getAttribute("data-jump-word"));
            const w = puzzle.placed.find((x) => x.id === wId);
            if (!w) return;
            activeDir = w.dir;
            const cells = getWordCells(w);
            const firstBlank = cells.find((c) => !c.locked && !c.userChar) || cells[0];
            if (firstBlank) selectedPos = { r: firstBlank.r, c: firstBlank.c };
            renderStage();
          };
        });

        const doneMenuBtn = stageEl.querySelector("#cw-done-menu");
        if (doneMenuBtn) {
          doneMenuBtn.onclick = () => {
            removeKeyListener();
            stageEl.classList.add("hidden");
            menuEl.classList.remove("hidden");
          };
        }
        const doneNextBtn = stageEl.querySelector("#cw-done-next");
        if (doneNextBtn) doneNextBtn.onclick = () => { if (initPuzzle()) renderStage(); };
      };

      if (!initPuzzle()) return;
      menuEl.classList.add("hidden");
      stageEl.classList.remove("hidden");
      bindGlobalKeyboard();
      renderStage();
    };

    container.querySelectorAll(".g-start-cw").forEach((btn) => {
      btn.onclick = () => {
        if (typeof this._activeSubgameCleanup === "function") {
          try { this._activeSubgameCleanup(); } catch {}
          this._activeSubgameCleanup = null;
        }
        startCrossword(btn.getAttribute("data-cw-preset") || "easy");
      };
    });

    container.querySelectorAll(".g-start-boggle").forEach((btn) => {
      btn.onclick = () => {
        removeKeyListener();
        if (typeof this._activeSubgameCleanup === "function") {
          try { this._activeSubgameCleanup(); } catch {}
          this._activeSubgameCleanup = null;
        }
        launchBoggleGame({
          stageEl,
          menuEl,
          fullBank,
          masteryConfig,
          getSelectedLibId: () => selectedLibId,
          setSelectedLibId: (id) => syncAllLibSelects(id),
          renderLibSelectOptions,
          getSessionRate: () => sessionRate,
          setSessionRate: (r) => { sessionRate = r; },
          store,
          db,
          getActiveUserId,
          initialSize: Number(container.querySelector("#g-bg-size-sel")?.value || 4),
          initialTimeMode: btn.getAttribute("data-bg-mode") || "120",
          registerCleanup: (fn) => { this._activeSubgameCleanup = fn; }
        });
      };
    });

    container.querySelectorAll(".g-start-ws").forEach((btn) => {
      btn.onclick = () => {
        removeKeyListener();
        if (typeof this._activeSubgameCleanup === "function") {
          try { this._activeSubgameCleanup(); } catch {}
          this._activeSubgameCleanup = null;
        }
        launchWordSearchGame({
          stageEl,
          menuEl,
          fullBank,
          masteryConfig,
          getSelectedLibId: () => selectedLibId,
          setSelectedLibId: (id) => syncAllLibSelects(id),
          renderLibSelectOptions,
          store,
          db,
          getActiveUserId,
          initialPresetKey: btn.getAttribute("data-ws-preset") || "easy",
          registerCleanup: (fn) => { this._activeSubgameCleanup = fn; }
        });
      };
    });

    container.querySelectorAll(".g-start-wm").forEach((btn) => {
      btn.onclick = () => {
        removeKeyListener();
        if (typeof this._activeSubgameCleanup === "function") {
          try { this._activeSubgameCleanup(); } catch {}
          this._activeSubgameCleanup = null;
        }
        launchWordMatchGame({
          stageEl,
          menuEl,
          fullBank,
          masteryConfig,
          getSelectedLibId: () => selectedLibId,
          setSelectedLibId: (id) => syncAllLibSelects(id),
          renderLibSelectOptions,
          getSessionRate: () => sessionRate,
          setSessionRate: (r) => { sessionRate = r; },
          store,
          db,
          getActiveUserId,
          initialMode: btn.getAttribute("data-wm-mode") || "en-zh",
          initialPairs: Number(container.querySelector("#g-wm-size-sel")?.value || 6),
          registerCleanup: (fn) => { this._activeSubgameCleanup = fn; }
        });
      };
    });
  }
};

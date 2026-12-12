// modules/lobby/script.js
// GEPT Oxford Club — 清爽測驗大廳（各測驗皆可於內部自由切換「全系統題庫／自訂題庫」與語速）

import { getFirebaseDb } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { getAccessLimits } from "../../assets/js/accessGate.js?v=20261212a";
import { loadSharedWordBank } from "../../assets/js/wordMastery.js?v=20261212a";
import {
  POOL_RECOGNITION,
  POOL_SPELLING,
  loadWrongBook,
  getWrongPoolCount
} from "../../assets/js/wrongBook.js?v=20261212a";

export default {
  id: "lobby",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const uid = store?.getState?.()?.userId || "50TEST";
    const limits = getAccessLimits();
    const qStats = store?.getState?.()?.profile?.questionStats || {};
    const pStats = store?.getState?.()?.profile?.practiceStats || {};

    const vocabCount = Number(qStats.vocabulary ?? 0);
    const senCount = Number(qStats.sentences ?? 0);
    const clozeCount = Number(qStats.cloze ?? 0);
    const readingCount = Number(qStats.reading ?? pStats.reading ?? 0);

    container.innerHTML = `
      <div class="space-y-6 pb-8 animate-fade-in">
        <!-- 英倫測驗大廳 Hero Banner -->
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-lobby.jpg" alt="GEPT 測驗大廳插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-6 sm:px-9 sm:py-7 max-w-2xl">
            <div class="flex items-center gap-2 mb-2.5">
              <span class="seal-stamp text-xs px-2.5 py-0.5">四大英檢特訓</span>
              <span class="text-xs font-bold text-mutedText">單字・句子・拼寫・閱讀全方位強化</span>
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              GEPT 英語測驗大廳
            </h1>
            <p class="ui-desc text-mutedText mt-2 max-w-lg leading-relaxed">
              選擇下方任一學習單元即可開練，進入後皆可自由調整「全系統題庫／自訂題庫」、發音開關與朗讀語速！
            </p>
          </div>
        </section>

        <!-- 主力雙冒險（單字＋情境句子） -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="w-1.5 h-5 rounded-full bg-cinnabar"></span>
            <h2 class="font-serif font-black text-lg text-indigoInk">核心字彙與語境認讀</h2>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            <button type="button" class="lobby-card academy-card academy-card-hover p-5 sm:p-6 text-left flex flex-col justify-between border-t-4 border-t-cinnabar cursor-pointer" data-target="vocabulary">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-12 h-12 rounded-2xl bg-rose-100/90 text-cinnabar flex items-center justify-center text-xl shadow-sm">
                    <i class="fa-solid fa-bullseye"></i>
                  </span>
                  <div class="flex items-center gap-1.5">
                    <span id="lobby-wrong-vocab" class="hidden px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-50 text-cinnabar border border-rose-200 font-mono">錯題 0</span>
                    <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-paperDark text-indigoInk border border-[#CFD9E7] font-mono">已答對 ${vocabCount} 題</span>
                  </div>
                </div>
                <h3 class="font-serif ui-section-title font-black text-indigoInk">1. 核心單字選擇題</h3>
                <p class="ui-desc text-mutedText mt-1.5">支援中→英、英→中雙向練習與多段語速英文朗讀，快速累積 GEPT 核心單字力。</p>
              </div>
              <div class="mt-4 pt-3 border-t border-[#E9EFF6] flex items-center justify-between text-xs font-black text-cinnabar">
                <span><i class="fa-solid fa-volume-high mr-1"></i>可調語速・支援自訂題庫</span>
                <span>開始練習 <i class="fa-solid fa-arrow-right ml-1"></i></span>
              </div>
            </button>

            <button type="button" class="lobby-card academy-card academy-card-hover p-5 sm:p-6 text-left flex flex-col justify-between border-t-4 border-t-jade cursor-pointer" data-target="sentences">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-12 h-12 rounded-2xl bg-emerald-100/90 text-jade flex items-center justify-center text-xl shadow-sm">
                    <i class="fa-solid fa-comments"></i>
                  </span>
                  <div class="flex items-center gap-1.5">
                    <span id="lobby-wrong-sentences" class="hidden px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-50 text-cinnabar border border-rose-200 font-mono">錯題 0</span>
                    <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-paperDark text-indigoInk border border-[#CFD9E7] font-mono">已答對 ${senCount} 題</span>
                  </div>
                </div>
                <h3 class="font-serif ui-section-title font-black text-indigoInk">2. 生活情境句子選擇</h3>
                <p class="ui-desc text-mutedText mt-1.5">在真實生活例句中挑出正確單字，作答後可朗讀完整句跟讀，同步訓練語感與聽力。</p>
              </div>
              <div class="mt-4 pt-3 border-t border-[#E9EFF6] flex items-center justify-between text-xs font-black text-jade">
                <span><i class="fa-solid fa-headphones mr-1"></i>例句跟讀・支援自訂題庫</span>
                <span>開始練習 <i class="fa-solid fa-arrow-right ml-1"></i></span>
              </div>
            </button>
          </div>
        </div>

        <!-- 拼寫與閱讀深化 -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="w-1.5 h-5 rounded-full bg-indigoInk"></span>
            <h2 class="font-serif font-black text-lg text-indigoInk">拼寫實戰與閱讀素養</h2>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            <button type="button" class="lobby-card academy-card academy-card-hover p-5 sm:p-6 text-left flex flex-col justify-between border-t-4 border-t-gilded cursor-pointer" data-target="cloze">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-12 h-12 rounded-2xl bg-amber-100/90 text-gilded flex items-center justify-center text-xl shadow-sm">
                    <i class="fa-solid fa-pen-nib"></i>
                  </span>
                  <div class="flex items-center gap-1.5">
                    <span id="lobby-wrong-cloze" class="hidden px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-50 text-cinnabar border border-rose-200 font-mono">錯題 0</span>
                    <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-paperDark text-indigoInk border border-[#CFD9E7] font-mono">已答對 ${clozeCount} 題</span>
                  </div>
                </div>
                <h3 class="font-serif ui-section-title font-black text-indigoInk">3. 智慧克漏字拼寫</h3>
                <p class="ui-desc text-mutedText mt-1.5">依上下文、首字提示與聽音拼字功能親手打出完整單字，徹底消滅拼字盲點。</p>
              </div>
              <div class="mt-4 pt-3 border-t border-[#E9EFF6] flex items-center justify-between text-xs font-black text-amber-800">
                <span><i class="fa-solid fa-keyboard mr-1"></i>聽寫提示・支援自訂題庫</span>
                <span>開始特訓 <i class="fa-solid fa-arrow-right ml-1"></i></span>
              </div>
            </button>

            <button type="button" class="lobby-card academy-card academy-card-hover p-5 sm:p-6 text-left flex flex-col justify-between border-t-4 border-t-indigoInk cursor-pointer" data-target="reading">
              <div>
                <div class="flex items-center justify-between gap-2 mb-3">
                  <span class="w-12 h-12 rounded-2xl bg-indigo-100/90 text-indigoInk flex items-center justify-center text-xl shadow-sm">
                    <i class="fa-solid fa-book-open-reader"></i>
                  </span>
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-paperDark text-indigoInk border border-[#CFD9E7] font-mono">已完成 ${readingCount} 篇</span>
                </div>
                <h3 class="font-serif ui-section-title font-black text-indigoInk">4. 克漏字閱讀測驗</h3>
                <p class="ui-desc text-mutedText mt-1.5">涵蓋 elem1～elem3 分級短文，支援下拉／選擇雙模式、頁內即時批改解析與全文朗讀。</p>
              </div>
              <div class="mt-4 pt-3 border-t border-[#E9EFF6] flex items-center justify-between text-xs font-black text-indigoInk">
                <span><i class="fa-solid fa-file-lines mr-1"></i>分級文章・可調語速跟讀</span>
                <span>開始閱讀 <i class="fa-solid fa-arrow-right ml-1"></i></span>
              </div>
            </button>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll(".lobby-card").forEach((card) => {
      card.onclick = () => {
        const target = card.getAttribute("data-target");
        window.SoundFX?.playTap?.();
        if (target) window.location.hash = target;
      };
    });

    try {
      const [words, wrongBook] = await Promise.all([
        loadSharedWordBank(db, { trialOnly: limits.isTrial, limit: limits.wordLimit }),
        loadWrongBook(uid, db)
      ]);

      const recCnt = getWrongPoolCount(words, wrongBook, POOL_RECOGNITION);
      const spellCnt = getWrongPoolCount(words, wrongBook, POOL_SPELLING);
      if (recCnt > 0) {
        ["#lobby-wrong-vocab", "#lobby-wrong-sentences"].forEach((sel) => {
          const el = container.querySelector(sel);
          if (el) { el.textContent = `錯題 ${recCnt}`; el.classList.remove("hidden"); }
        });
      }
      if (spellCnt > 0) {
        const el = container.querySelector("#lobby-wrong-cloze");
        if (el) { el.textContent = `錯題 ${spellCnt}`; el.classList.remove("hidden"); }
      }
    } catch (err) {
      console.warn("[Lobby] 讀取錯題數失敗:", err);
    }
  }
};

// modules/card/script.js
// 玩轉 GEPT 英檢學院 — 新版季期輪替混池、節慶獨立池、12+1 隱藏卡解鎖與半價回收系統
import "https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js";
import "https://www.gstatic.com/firebasejs/9.23.0/firebase-database-compat.js";
import {
  buildSeriesCatalog,
  evaluateSeasonPools,
  getSeriesProgress,
  buildWeightedDrawPool,
  drawWeightedCards,
  getTaipeiDateKey
} from "../../assets/js/cardRules.js?v=20261219b";

const CARDS_META_CACHE_KEY = "boshen_cards_meta_v2_cache";
const CARD_SETS_CACHE_KEY = "boshen_card_sets_v2_cache";
const CARDS_VER_CACHE_KEY = "boshen_cards_versions_v2";
const CARD_IMAGE_CACHE_NAME = "boshen-owned-card-images-v2";
const DEFAULT_CARD_BACK_URL = "https://raw.githubusercontent.com/chtungGH/boshen-study2/main/GEPTEL/images/cards/cardback.jpg";
const resolvedImageBlobMap = new Map();

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readJsonCache(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonCache(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function getFastImageSrc(remoteUrl) {
  if (!remoteUrl) return "";
  return resolvedImageBlobMap.get(remoteUrl) || remoteUrl;
}

async function hydrateCachedImages(urls = []) {
  if (typeof window === "undefined" || !("caches" in window)) return false;
  const targets = [...new Set(urls.filter((u) => u && !resolvedImageBlobMap.has(u)))];
  if (targets.length === 0) return false;
  let hydrated = false;
  try {
    const cache = await caches.open(CARD_IMAGE_CACHE_NAME);
    await Promise.all(
      targets.map(async (url) => {
        try {
          const hit = await cache.match(url);
          if (hit && hit.ok) {
            const blob = await hit.blob();
            if (blob && blob.size > 0) {
              resolvedImageBlobMap.set(url, URL.createObjectURL(blob));
              hydrated = true;
            }
          }
        } catch {}
      })
    );
  } catch {}
  return hydrated;
}

function cacheOwnedCardImages(urls = []) {
  const targets = [...new Set(urls.filter(Boolean))];
  if (targets.length === 0 || typeof window === "undefined") return;
  // 使用瀏覽器原生 Image 預載，避免對未設 CORS Header 的 Cloudflare R2 觸發 fetch CORS 報錯
  targets.forEach((url) => {
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    } catch {}
  });
}

export default {
  id: "card",

  init: async function (container) {
    const store = window.UserStore;
    let currentLicenseKey = store
      ? store.getState().userId
      : (localStorage.getItem("boshen_license_key") || "50TEST");

    container.innerHTML = `
      <style>
        @keyframes bagPulse {
          0%, 100% { transform: scale(1) rotate(0deg); }
          25% { transform: scale(1.06) rotate(-3deg); }
          75% { transform: scale(1.06) rotate(3deg); }
        }
        @keyframes cardPopIn {
          0% { opacity: 0; transform: translateY(32px) scale(0.35); }
          70% { opacity: 1; transform: translateY(-6px) scale(1.04); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes cardCollectFly {
          0% { opacity: 1; transform: translateY(0) scale(1); }
          100% { opacity: 0; transform: translateY(-68px) scale(0.25); }
        }
        @keyframes secretGlow {
          0%, 100% { box-shadow: 0 0 0 2px rgba(212, 155, 53, 0.55), 0 8px 24px rgba(212, 155, 53, 0.28); }
          50% { box-shadow: 0 0 0 3px rgba(245, 198, 92, 0.95), 0 12px 32px rgba(212, 155, 53, 0.5); }
        }
        .gacha-bag-anim { animation: bagPulse 0.9s ease-in-out infinite; }
        .gacha-card-enter { animation: cardPopIn 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .gacha-card-collect { animation: cardCollectFly 0.52s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
        .secret-gold-glow { animation: secretGlow 2.4s ease-in-out infinite; }
        .flip-scene { perspective: 1000px; }
        .flip-inner {
          position: relative;
          width: 100%;
          height: 100%;
          transition: transform 0.65s cubic-bezier(0.34, 1.56, 0.64, 1);
          transform-style: preserve-3d;
        }
        .flip-inner.is-flipped { transform: rotateY(180deg); }
        .flip-face {
          position: absolute;
          inset: 0;
          backface-visibility: hidden;
          -webkit-backface-visibility: hidden;
        }
        .flip-front { transform: rotateY(180deg); }
      </style>

      <div class="space-y-5 animate-fade-in" style="padding-bottom: 60px;">
        <!-- 繪本卡牌圖鑑 Hero Banner -->
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-cards.jpg" alt="卡牌圖鑑插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-5 sm:px-9 sm:py-7 max-w-3xl">
            <div class="flex flex-wrap items-center gap-2 mb-2">
              <span class="seal-stamp text-xs px-2.5 py-0.5">典藏卡牌工坊</span>
              <span id="card-hero-season-badge" class="text-xs font-black text-indigoInk bg-white/90 px-2.5 py-0.5 rounded-full border border-[#CFD9E7]">載入季期中...</span>
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              GEPT 季期典藏卡牌圖鑑
            </h1>
            <p class="ui-desc text-mutedText mt-1.5 max-w-xl leading-relaxed">
              每季開放當季主題混池與節慶限定卡池，累積練習點數就能收集全系列原創典藏卡，集滿單一系列更有神秘典藏卡現身！
            </p>
            <div class="flex flex-wrap items-center gap-2.5 mt-4">
              <div class="flex items-center bg-white/95 px-3.5 py-2 rounded-full border border-[#CFD9E7] shadow-sm text-xs font-black text-indigoInk">
                <i class="fa-solid fa-coins text-gilded mr-1.5"></i>
                持有 <span id="card-user-coins" class="font-black text-cinnabar mx-1">--</span> 點
              </div>
              <button id="open-recycle-btn" class="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 font-black text-xs rounded-xl border border-amber-300 transition cursor-pointer shadow-sm">
                <i class="fa-solid fa-recycle mr-1"></i>多餘卡換點 (<span id="recycle-excess-count">0</span>張)
              </button>
              <button id="card-back-btn" class="px-3.5 py-2 bg-white/90 hover:bg-paperDark text-indigoInk font-bold text-xs rounded-xl border border-[#CFD9E7] transition cursor-pointer">
                ← 返回大廳
              </button>
            </div>
          </div>
        </section>

        <!-- 🎯 抽卡工坊（當季常駐混池 ＋ 節慶限定獨立池切換） -->
        <section id="card-pool-studio" class="academy-card p-4 sm:p-5 space-y-4">
          <div id="pool-switcher-tabs" class="flex flex-wrap items-center gap-2"></div>
          <div id="pool-active-panel" class="rounded-2xl border border-[#DCE5F0] bg-[#FAFBFD] p-4 sm:p-5 space-y-3.5">
            <p class="text-xs font-bold text-mutedText">正在載入當季卡池資訊...</p>
          </div>
        </section>

        <!-- 📚 系列切換列（預設進場只載入第 1 系列 13 張） -->
        <section class="academy-card p-3 sm:p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black text-indigoInk"><i class="fa-solid fa-book-open text-cinnabar mr-1"></i>選擇圖鑑系列</span>
              <span id="series-scope-hint" class="text-[11px] font-bold text-mutedText">每次僅顯示所選系列，流暢省流量</span>
            </div>
            <div class="flex items-center gap-1.5">
              <button id="tab-scope-current" class="px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer bg-indigoInk text-white">當季開放</button>
              <button id="tab-scope-archived" class="px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer bg-white border border-[#CFD9E7] text-mutedText hover:text-indigoInk hidden">🏛️ 歷屆典藏 (<span id="archived-owned-series-count">0</span>)</button>
            </div>
          </div>
          <div id="card-series-tabs" class="flex flex-wrap items-center gap-2">
            <span class="px-3 py-1.5 text-xs text-mutedText font-bold">載入系列中...</span>
          </div>
        </section>

        <!-- 🖼️ 當前選定系列的 13 張圖鑑展示區 -->
        <section class="academy-card p-4 sm:p-6 space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E9EFF6]">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 id="card-stats-title" class="font-serif font-black text-lg sm:text-xl text-indigoInk">載入中...</h3>
                <span id="card-series-status-badge" class="text-[11px] font-black px-2.5 py-0.5 rounded-full border"></span>
              </div>
              <p id="card-series-desc" class="text-xs text-mutedText font-medium"></p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span id="card-collection-progress" class="text-xs font-black text-indigoInk bg-slate-100 px-3 py-1 rounded-full border border-slate-200">一般卡 0 / 12</span>
              <span id="card-secret-progress" class="text-xs font-black text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-300">🔒 隱藏卡未解鎖</span>
            </div>
          </div>

          <!-- 👑 神秘隱藏卡專屬置中舞台（集滿前 12 張才現身於最上面正中間，抽中前呈翻面狀態） -->
          <div id="card-secret-showcase" class="hidden flex flex-col items-center justify-center py-2 border-b border-[#E9EFF6]"></div>

          <!-- 一般卡網格：12 張整齊排列（手機 2 張、桌機 4 張一列） -->
          <div id="card-grid-container" class="grid grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-4 pt-1">
            <p class="text-mutedText text-center col-span-full py-8 font-bold">正在載入卡牌資料...</p>
          </div>
        </section>
      </div>

      <!-- 🎁 抽卡互動舞台 Modal（同時支援單抽 1 張與 1 包 3 張） -->
      <div id="gacha-modal" class="fixed inset-0 bg-slate-950/90 backdrop-blur-md z-50 hidden flex items-center justify-center p-4 overflow-y-auto">
        <div class="bg-slate-900 border border-amber-500/40 rounded-3xl max-w-3xl w-full p-5 sm:p-8 space-y-5 relative shadow-2xl my-auto" style="color: #f8fafc;">
          <div class="text-center space-y-1">
            <h3 id="gacha-stage-title" class="text-xl sm:text-2xl font-black text-amber-300">🎒 召喚卡包中...</h3>
            <p id="gacha-stage-hint" class="text-xs sm:text-sm text-slate-400">能量正在聚集，準備揭曉新卡牌！</p>
          </div>

          <div id="gacha-bag-stage" class="py-10 flex flex-col items-center justify-center space-y-4">
            <div class="gacha-bag-anim w-36 h-44 rounded-3xl bg-gradient-to-br from-amber-500 via-rose-600 to-indigo-700 p-1 shadow-2xl flex items-center justify-center">
              <div class="w-full h-full bg-slate-950/85 rounded-[20px] flex flex-col items-center justify-center space-y-2 border border-amber-400/30">
                <span id="gacha-bag-emoji" class="text-5xl">🎁</span>
                <span id="gacha-bag-label" class="text-xs font-black tracking-widest text-amber-300">MYSTERY PACK</span>
              </div>
            </div>
            <span id="gacha-bag-sub" class="text-xs font-bold text-amber-300 animate-pulse">✨ 正在開啟卡包...</span>
          </div>

          <div id="gacha-cards-stage" class="hidden grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5"></div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
            <span id="gacha-flip-counter" class="text-xs font-bold text-slate-400"></span>
            <div class="flex items-center gap-2">
              <button id="gacha-flip-all-btn" type="button" class="hidden whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-black text-xs transition cursor-pointer hover:brightness-110" style="background-color:#1e293b; color:#fde68a; border:1px solid rgba(251,191,36,0.55);">
                <i class="fa-solid fa-wand-magic-sparkles" style="color:#fde68a;"></i>
                <span style="color:#fde68a;">全部翻開</span>
              </button>
              <button id="gacha-finish-btn" type="button" class="whitespace-nowrap px-6 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-xs rounded-xl transition cursor-pointer disabled:cursor-not-allowed" disabled>
                完成並收入圖鑑
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 🔍 卡牌放大檢視 Modal -->
      <div id="card-modal" class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[60] hidden flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-slate-700 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 relative shadow-2xl" style="color: #f8fafc;">
          <button id="modal-close-btn" class="absolute top-4 right-4 w-8 h-8 bg-slate-800 hover:bg-slate-700 rounded-full flex items-center justify-center font-bold text-slate-400 hover:text-white transition cursor-pointer">✕</button>

          <div class="flex items-center justify-between pr-8">
            <span id="modal-card-id" class="font-mono text-xs font-bold text-amber-300">--</span>
            <span id="modal-card-badge" class="px-2.5 py-0.5 rounded-full text-[11px] font-black border">--</span>
          </div>

          <div class="w-full aspect-[3/4] bg-slate-950 rounded-2xl overflow-hidden flex items-center justify-center border border-slate-800 shadow-inner relative">
            <img id="modal-card-img" src="" alt="" class="w-full h-full object-cover hidden">
            <div id="modal-card-placeholder" class="text-center px-6 space-y-2 hidden">
              <div class="text-5xl">🔒</div>
              <p id="modal-card-lock-note" class="text-xs font-bold text-slate-400"></p>
            </div>
            <span id="modal-card-count" class="absolute top-3 right-3 px-3 py-1 bg-indigo-600 text-white rounded-full text-xs font-black shadow hidden">持有 x1</span>
          </div>

          <div class="space-y-1 text-center">
            <h3 id="modal-card-name" class="font-black text-xl text-slate-100">--</h3>
            <p id="modal-card-category" class="text-xs text-slate-400">--</p>
          </div>

          <p id="modal-card-desc" class="text-xs sm:text-sm text-slate-300 bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 leading-relaxed min-h-[56px]">--</p>

          <div id="modal-card-actions" class="flex flex-wrap items-center justify-between gap-2 pt-1"></div>
        </div>
      </div>

      <!-- ♻️ 多餘重複卡半價回收 Modal -->
      <div id="recycle-modal" class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[60] hidden flex items-center justify-center p-4 overflow-y-auto">
        <div class="bg-white border border-[#CFD9E7] rounded-3xl max-w-2xl w-full p-5 sm:p-6 space-y-4 relative shadow-2xl my-auto">
          <div class="flex items-start justify-between gap-3 pb-3 border-b border-[#E9EFF6]">
            <div>
              <h3 class="font-serif font-black text-lg text-indigoInk">♻️ 多餘重複卡半價回收</h3>
              <p id="recycle-rule-note" class="text-xs text-mutedText font-bold mt-0.5">每張多餘重複卡可半價換回 +25 點（自動保護每種至少保留 1 張，絕不誤賣！）</p>
            </div>
            <button id="recycle-close-btn" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 font-black cursor-pointer">✕</button>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs">
            <span id="recycle-summary-text" class="font-black text-amber-900">已選取 0 張 ＝ 換回 +0 點</span>
            <div class="flex items-center gap-2">
              <button id="recycle-select-all-btn" class="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black cursor-pointer">一鍵全選多餘卡</button>
              <button id="recycle-clear-btn" class="px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 font-black cursor-pointer">清除</button>
            </div>
          </div>

          <div id="recycle-list-container" class="max-h-[46vh] overflow-y-auto space-y-2 pr-1"></div>

          <div class="flex items-center justify-end gap-2 pt-3 border-t border-[#E9EFF6]">
            <button id="recycle-cancel-btn" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer">取消</button>
            <button id="recycle-confirm-btn" class="px-5 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover disabled:bg-slate-300 text-white font-black text-xs shadow cursor-pointer disabled:cursor-not-allowed" disabled>
              確認回收換點
            </button>
          </div>
        </div>
      </div>
    `;

    // 初始化 Firebase
    if (!firebase.apps.length) {
      firebase.initializeApp({
        databaseURL: "https://chtreadingcompre-default-rtdb.firebaseio.com/"
      });
    }
    const db = firebase.database();

    // DOM 參照
    const coinsDisplay = container.querySelector("#card-user-coins");
    const heroSeasonBadge = container.querySelector("#card-hero-season-badge");
    const recycleExcessCountEl = container.querySelector("#recycle-excess-count");
    const poolSwitcherTabs = container.querySelector("#pool-switcher-tabs");
    const poolActivePanel = container.querySelector("#pool-active-panel");
    const tabScopeCurrent = container.querySelector("#tab-scope-current");
    const tabScopeArchived = container.querySelector("#tab-scope-archived");
    const archivedOwnedCountEl = container.querySelector("#archived-owned-series-count");
    const seriesTabsEl = container.querySelector("#card-series-tabs");
    const statsTitle = container.querySelector("#card-stats-title");
    const seriesStatusBadge = container.querySelector("#card-series-status-badge");
    const seriesDescEl = container.querySelector("#card-series-desc");
    const collectionProgressEl = container.querySelector("#card-collection-progress");
    const secretProgressEl = container.querySelector("#card-secret-progress");
    const secretShowcaseEl = container.querySelector("#card-secret-showcase");
    const gridContainer = container.querySelector("#card-grid-container");

    // 抽卡舞台 Modal DOM
    const gachaModal = container.querySelector("#gacha-modal");
    const gachaStageTitle = container.querySelector("#gacha-stage-title");
    const gachaStageHint = container.querySelector("#gacha-stage-hint");
    const gachaBagStage = container.querySelector("#gacha-bag-stage");
    const gachaBagEmoji = container.querySelector("#gacha-bag-emoji");
    const gachaBagLabel = container.querySelector("#gacha-bag-label");
    const gachaBagSub = container.querySelector("#gacha-bag-sub");
    const gachaCardsStage = container.querySelector("#gacha-cards-stage");
    const gachaFlipCounter = container.querySelector("#gacha-flip-counter");
    const gachaFlipAllBtn = container.querySelector("#gacha-flip-all-btn");
    const gachaFinishBtn = container.querySelector("#gacha-finish-btn");

    // 單卡詳情 Modal DOM
    const cardModal = container.querySelector("#card-modal");
    const modalCardId = container.querySelector("#modal-card-id");
    const modalCardBadge = container.querySelector("#modal-card-badge");
    const modalCardImg = container.querySelector("#modal-card-img");
    const modalCardPlaceholder = container.querySelector("#modal-card-placeholder");
    const modalCardLockNote = container.querySelector("#modal-card-lock-note");
    const modalCardCount = container.querySelector("#modal-card-count");
    const modalCardName = container.querySelector("#modal-card-name");
    const modalCardCategory = container.querySelector("#modal-card-category");
    const modalCardDesc = container.querySelector("#modal-card-desc");
    const modalCardActions = container.querySelector("#modal-card-actions");

    // 回收 Modal DOM
    const recycleModal = container.querySelector("#recycle-modal");
    const recycleRuleNote = container.querySelector("#recycle-rule-note");
    const recycleSummaryText = container.querySelector("#recycle-summary-text");
    const recycleListContainer = container.querySelector("#recycle-list-container");
    const recycleConfirmBtn = container.querySelector("#recycle-confirm-btn");

    container.querySelector("#card-back-btn").onclick = () => {
      window.location.hash = "home";
    };
    container.querySelector("#modal-close-btn").onclick = () => cardModal.classList.add("hidden");
    cardModal.onclick = (e) => {
      if (e.target === cardModal) cardModal.classList.add("hidden");
    };
    const closeRecycleModal = () => recycleModal.classList.add("hidden");
    container.querySelector("#recycle-close-btn").onclick = closeRecycleModal;
    container.querySelector("#recycle-cancel-btn").onclick = closeRecycleModal;
    recycleModal.onclick = (e) => {
      if (e.target === recycleModal) closeRecycleModal();
    };

    // 狀態
    let allCardsMeta = {};
    let cardSetsMap = {};
    let seriesList = [];
    let pools = evaluateSeasonPools([]);
    let userCards = {};
    let userCoins = 0;

    // 抽卡工坊當前選中卡池：{ mode: 'season' } 或 { mode: 'event', category: '聖誕佳節' }
    let activeDrawTarget = { mode: "season", category: "" };
    // 圖鑑頁籤範圍：'current'（當季開放＋節慶）| 'archived'（歷屆典藏）
    let activeScope = "current";
    // 當前選定顯示的系列名稱（預設進場只顯示第 1 個系列 13 張！）
    let activeSeriesCategory = "";

    let gachaTimers = [];
    let lastDrawnCards = [];
    let isCollecting = false;
    let isDrawing = false;
    let recycleDraft = {};

    const getRuleNum = (key, fb) => (store?.getRule ? Number(store.getRule(key, fb)) : fb);

    function clearGachaTimers() {
      gachaTimers.forEach((id) => clearTimeout(id));
      gachaTimers = [];
    }

    function getValidCardMap() {
      const map = new Map();
      seriesList.forEach((s) => s.cards.forEach((c) => map.set(c.id, { card: c, series: s })));
      return map;
    }

    function computeExcessStats() {
      const cardMap = getValidCardMap();
      const items = [];
      let totalExcess = 0;
      Object.entries(userCards || {}).forEach(([id, rawCnt]) => {
        const cnt = Math.floor(Number(rawCnt || 0));
        if (cnt < 2) return;
        const found = cardMap.get(id);
        if (!found) return;
        const maxRecycle = cnt - 1;
        totalExcess += maxRecycle;
        items.push({
          id,
          card: found.card,
          series: found.series,
          owned: cnt,
          maxRecycle
        });
      });
      items.sort((a, b) => a.series.sortOrder - b.series.sortOrder || a.card.indexInSeries - b.card.indexInSeries);
      return { items, totalExcess };
    }

    function updateHeaderCoinsAndExcess() {
      coinsDisplay.textContent = userCoins;
      const { totalExcess } = computeExcessStats();
      recycleExcessCountEl.textContent = totalExcess;
    }

    function rebuildCatalogAndPools() {
      seriesList = buildSeriesCatalog(allCardsMeta, cardSetsMap);
      pools = evaluateSeasonPools(seriesList, getTaipeiDateKey());

      // 若選中的 event 池已不存在，退回當季常駐混池
      if (activeDrawTarget.mode === "event") {
        const exists = pools.activeEventSeries.some((s) => s.category === activeDrawTarget.category);
        if (!exists) activeDrawTarget = { mode: "season", category: "" };
      }

      // 預設進場只留第一個系列（當季常駐第 1 套；若無則第一個節慶；再無則全部第一個）
      const currentTabSeries = [...pools.activeSeasonSeries, ...pools.activeEventSeries];
      const archivedOwnedSeries = [...pools.archivedSeries, ...pools.giftSeries].filter((s) =>
        s.cards.some((c) => Number(userCards[c.id] || 0) > 0)
      );

      if (activeScope === "archived" && archivedOwnedSeries.length === 0) {
        activeScope = "current";
      }

      const poolForScope = activeScope === "archived" ? archivedOwnedSeries : currentTabSeries;
      if (!activeSeriesCategory || !poolForScope.some((s) => s.category === activeSeriesCategory)) {
        activeSeriesCategory = poolForScope[0]?.category || seriesList[0]?.category || "";
      }

      // Hero 季期徽章
      const daysText = typeof pools.seasonDaysLeft === "number" ? `・剩餘 ${pools.seasonDaysLeft} 天` : "";
      const eventHint = pools.activeEventSeries.length > 0
        ? ` ＋ 🎄 ${pools.activeEventSeries.map((e) => e.category).join("、")}`
        : "";
      heroSeasonBadge.textContent = `✨ ${pools.seasonLabel}（${pools.activeSeasonSeries.length} 套混池${daysText}）${eventHint}`;

      // 歷屆典藏按鈕顯示控制
      archivedOwnedCountEl.textContent = archivedOwnedSeries.length;
      if (archivedOwnedSeries.length > 0) {
        tabScopeArchived.classList.remove("hidden");
      } else {
        tabScopeArchived.classList.add("hidden");
      }

      updateHeaderCoinsAndExcess();
      renderPoolStudio();
      renderSeriesTabs();
      renderActiveSeriesGrid();
    }

    function renderPoolStudio() {
      const unlockNeed = getRuleNum("secret_card_unlock_count", 12);
      const secretWeight = getRuleNum("secret_card_weight", 5);
      const singleCost = getRuleNum("gacha_single_cost", 50);
      const defaultPackCost = getRuleNum("gacha_pack_cost", 140);
      const defaultPackSize = getRuleNum("gacha_pack_size", 3);

      // 1. 切換按鈕（當季常駐混池 + 各檔期內節慶獨立池）
      poolSwitcherTabs.innerHTML = "";

      const seasonBtn = document.createElement("button");
      const isSeasonSelected = activeDrawTarget.mode === "season";
      seasonBtn.type = "button";
      seasonBtn.className = isSeasonSelected
        ? "px-4 py-2 rounded-xl text-xs sm:text-sm font-black bg-indigoInk text-white shadow cursor-pointer"
        : "px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white border border-[#CFD9E7] text-indigoInk hover:bg-paperDark cursor-pointer";
      const sDays = typeof pools.seasonDaysLeft === "number" ? `・剩 ${pools.seasonDaysLeft} 天` : "";
      seasonBtn.textContent = `✨ ${pools.seasonLabel}・混池（${pools.activeSeasonSeries.length} 套${sDays}）`;
      seasonBtn.onclick = () => {
        activeDrawTarget = { mode: "season", category: "" };
        if (pools.activeSeasonSeries.length > 0) {
          activeScope = "current";
          if (!pools.activeSeasonSeries.some((s) => s.category === activeSeriesCategory)) {
            activeSeriesCategory = pools.activeSeasonSeries[0].category;
          }
        }
        renderPoolStudio();
        renderSeriesTabs();
        renderActiveSeriesGrid();
      };
      poolSwitcherTabs.appendChild(seasonBtn);

      pools.activeEventSeries.forEach((ev) => {
        const isEvSelected = activeDrawTarget.mode === "event" && activeDrawTarget.category === ev.category;
        const evBtn = document.createElement("button");
        evBtn.type = "button";
        evBtn.className = isEvSelected
          ? "px-4 py-2 rounded-xl text-xs sm:text-sm font-black bg-cinnabar text-white shadow cursor-pointer"
          : "px-4 py-2 rounded-xl text-xs sm:text-sm font-black bg-rose-50 border border-rose-300 text-cinnabar hover:bg-rose-100 cursor-pointer";
        const eDays = typeof ev.daysLeft === "number" ? `・剩 ${ev.daysLeft} 天` : "";
        evBtn.textContent = `🎄 ${ev.category}（限時獨立池${eDays}）`;
        evBtn.onclick = () => {
          activeDrawTarget = { mode: "event", category: ev.category };
          activeScope = "current";
          activeSeriesCategory = ev.category;
          renderPoolStudio();
          renderSeriesTabs();
          renderActiveSeriesGrid();
        };
        poolSwitcherTabs.appendChild(evBtn);
      });

      // 2. 當前卡池詳情與抽卡按鈕
      const isEvent = activeDrawTarget.mode === "event";
      const activeEventObj = isEvent
        ? pools.activeEventSeries.find((s) => s.category === activeDrawTarget.category)
        : null;

      const weighted = buildWeightedDrawPool({
        mode: isEvent ? "event" : "season",
        eventCategory: activeEventObj?.category || "",
        pools,
        userCards,
        unlockNeed,
        secretWeight
      });

      const packCost = isEvent && activeEventObj?.packCost > 0 ? activeEventObj.packCost : defaultPackCost;
      const packSize = isEvent && activeEventObj?.packSize > 0 ? activeEventObj.packSize : defaultPackSize;
      const evSingleCost = isEvent && activeEventObj?.packCost > 0
        ? Math.max(10, Math.round((activeEventObj.packCost / Math.max(1, packSize)) * 1.07 / 5) * 5)
        : singleCost;
      const actualSingleCost = isEvent && activeEventObj?.packCost === defaultPackCost ? singleCost : (isEvent ? evSingleCost : singleCost);

      const unlockedSecretCount = weighted.unlockedSecretCards.length;
      const targetNames = weighted.targetSeries.map((s) => s.category);
      const regularPoolSize = weighted.entries.filter((e) => !e.isSecret).length;

      const secretBannerHtml = unlockedSecretCount > 0
        ? `<div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black">
             ✨ 神秘典藏卡已現身：${escapeHtml(weighted.unlockedSecretCards.map((c) => c.category).join("、"))}
           </div>`
        : `<div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold">
             ✨ 集滿任一系列 ${unlockNeed} 張卡牌，即可喚醒該系列的神秘典藏卡
           </div>`;

      poolActivePanel.className = isEvent
        ? "rounded-2xl border-2 border-rose-300 bg-gradient-to-br from-rose-50 via-white to-amber-50 p-4 sm:p-5 space-y-3.5"
        : "rounded-2xl border border-[#DCE5F0] bg-[#FAFBFD] p-4 sm:p-5 space-y-3.5";

      poolActivePanel.innerHTML = `
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="font-serif font-black text-base sm:text-lg ${isEvent ? "text-cinnabar" : "text-indigoInk"}">
                ${isEvent ? `🎄 限時特別卡池：${escapeHtml(activeEventObj.category)}` : `✨ ${escapeHtml(pools.seasonLabel)}・常駐混池`}
              </h2>
              ${
                isEvent && activeEventObj?.seasonEnd
                  ? `<span class="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-rose-100 text-cinnabar border border-rose-300">檔期至 ${escapeHtml(activeEventObj.seasonEnd)}${typeof activeEventObj.daysLeft === "number" ? `（剩 ${activeEventObj.daysLeft} 天）` : ""}</span>`
                  : typeof pools.seasonDaysLeft === "number"
                    ? `<span class="text-[11px] font-black px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigoInk border border-indigo-200">本季剩餘 ${pools.seasonDaysLeft} 天</span>`
                    : ""
              }
            </div>
            <p class="text-xs text-mutedText font-medium leading-relaxed">
              ${
                isEvent
                  ? `${escapeHtml(activeEventObj.description || "限時節慶專屬系列")}（限時獨立卡池，專屬收集本系列卡牌）`
                  : `本季收錄 <strong>${targetNames.length} 套系列</strong>（${escapeHtml(targetNames.join("、"))}）`
              }
            </p>
            <div>${secretBannerHtml}</div>
          </div>

          <div class="flex flex-wrap items-center gap-2.5 shrink-0">
            <button id="btn-draw-single" type="button" class="px-4 py-2.5 rounded-xl bg-white hover:bg-paperDark border-2 border-indigoInk text-indigoInk font-black text-xs sm:text-sm transition cursor-pointer shadow-sm">
              🎴 單抽 1 張（${actualSingleCost} 點）
            </button>
            <button id="btn-draw-pack" type="button" class="px-5 py-2.5 rounded-xl ${isEvent ? "bg-cinnabar hover:bg-cinnabarHover" : "bg-indigoInk hover:bg-indigoLight"} text-white font-black text-xs sm:text-sm transition cursor-pointer shadow btn-storybook">
              🎁 抽 1 包 ${packSize} 張（${packCost} 點）
            </button>
          </div>
        </div>
      `;

      poolActivePanel.querySelector("#btn-draw-single").onclick = () =>
        executeDraw({ drawCount: 1, cost: actualSingleCost, noDuplicateInPack: false });
      poolActivePanel.querySelector("#btn-draw-pack").onclick = () =>
        executeDraw({ drawCount: packSize, cost: packCost, noDuplicateInPack: true });
    }

    function renderSeriesTabs() {
      const unlockNeed = getRuleNum("secret_card_unlock_count", 12);
      const currentTabSeries = [...pools.activeSeasonSeries, ...pools.activeEventSeries];
      const archivedOwnedSeries = [...pools.archivedSeries, ...pools.giftSeries].filter((s) =>
        s.cards.some((c) => Number(userCards[c.id] || 0) > 0)
      );

      // 更新範圍按鈕樣式
      tabScopeCurrent.className = activeScope === "current"
        ? "px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer bg-indigoInk text-white"
        : "px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer bg-white border border-[#CFD9E7] text-mutedText hover:text-indigoInk";
      tabScopeArchived.className = `${archivedOwnedSeries.length === 0 ? "hidden " : ""}px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
        activeScope === "archived"
          ? "bg-amber-600 text-white"
          : "bg-white border border-amber-300 text-amber-800 hover:bg-amber-50"
      }`;

      const list = activeScope === "archived" ? archivedOwnedSeries : currentTabSeries;
      seriesTabsEl.innerHTML = "";

      if (list.length === 0) {
        seriesTabsEl.innerHTML = `<span class="text-xs font-bold text-mutedText px-2 py-1">目前此分類尚無系列</span>`;
        return;
      }

      list.forEach((series) => {
        const prog = getSeriesProgress(series, userCards, unlockNeed);
        const isActive = activeSeriesCategory === series.category;
        const isEv = series.poolStatus === "active_event";
        const badgeText = prog.isCompleted
          ? `👑 ${prog.totalOwned}/${prog.totalCards}`
          : prog.secretUnlocked
            ? `✨ ${prog.ownedRegular}/${prog.regularTotal}`
            : `${prog.ownedRegular}/${prog.regularTotal}`;

        const btn = document.createElement("button");
        btn.type = "button";
        if (prog.isCompleted) {
          btn.className = isActive
            ? "px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer shadow-md border border-amber-700 text-white bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 ring-2 ring-amber-300"
            : "px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer shadow-sm border border-amber-500 text-amber-950 bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-200 hover:brightness-95";
        } else if (prog.secretUnlocked) {
          btn.className = isActive
            ? "px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer shadow-sm border border-amber-600 bg-amber-500 text-white"
            : "px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer border border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100";
        } else {
          btn.className = isActive
            ? `px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer shadow-sm ${isEv ? "bg-cinnabar text-white" : "bg-indigoInk text-white"}`
            : `px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                isEv
                  ? "bg-rose-50 border-rose-300 text-cinnabar hover:bg-rose-100"
                  : "bg-white border-[#CFD9E7] text-indigoInk hover:bg-paperDark"
              }`;
        }
        btn.textContent = `${isEv ? "🎄 " : ""}${series.category} (${badgeText})`;
        btn.onclick = () => {
          activeSeriesCategory = series.category;
          renderSeriesTabs();
          renderActiveSeriesGrid();
        };
        seriesTabsEl.appendChild(btn);
      });
    }

    tabScopeCurrent.onclick = () => {
      activeScope = "current";
      const list = [...pools.activeSeasonSeries, ...pools.activeEventSeries];
      if (list.length > 0 && !list.some((s) => s.category === activeSeriesCategory)) {
        activeSeriesCategory = list[0].category;
      }
      renderSeriesTabs();
      renderActiveSeriesGrid();
    };
    tabScopeArchived.onclick = () => {
      activeScope = "archived";
      const list = [...pools.archivedSeries, ...pools.giftSeries].filter((s) =>
        s.cards.some((c) => Number(userCards[c.id] || 0) > 0)
      );
      if (list.length > 0 && !list.some((s) => s.category === activeSeriesCategory)) {
        activeSeriesCategory = list[0].category;
      }
      renderSeriesTabs();
      renderActiveSeriesGrid();
    };

    function renderActiveSeriesGrid() {
      const unlockNeed = getRuleNum("secret_card_unlock_count", 12);
      const series = seriesList.find((s) => s.category === activeSeriesCategory);
      gridContainer.innerHTML = "";

      if (!series) {
        statsTitle.textContent = "尚無可顯示的卡牌系列";
        seriesDescEl.textContent = "";
        gridContainer.innerHTML = `<p class="text-mutedText text-center col-span-full py-10 font-bold">請確認雲端已完成 cards_meta 與 card_sets 同步。</p>`;
        return;
      }

      const prog = getSeriesProgress(series, userCards, unlockNeed);
      const poolSeriesObj =
        pools.activeSeasonSeries.find((s) => s.category === series.category) ||
        pools.activeEventSeries.find((s) => s.category === series.category) ||
        pools.archivedSeries.find((s) => s.category === series.category) ||
        series;

      statsTitle.textContent = `${poolSeriesObj.poolStatus === "active_event" ? "🎄 " : ""}${series.category}（共 ${series.totalCount} 張）`;
      seriesDescEl.textContent = series.description || "";

      if (poolSeriesObj.poolStatus === "active_event") {
        seriesStatusBadge.className = "text-[11px] font-black px-2.5 py-0.5 rounded-full bg-rose-50 text-cinnabar border border-rose-300";
        seriesStatusBadge.textContent = `限時限定池${typeof poolSeriesObj.daysLeft === "number" ? `・剩 ${poolSeriesObj.daysLeft} 天` : ""}`;
      } else if (poolSeriesObj.poolStatus === "active_season") {
        seriesStatusBadge.className = "text-[11px] font-black px-2.5 py-0.5 rounded-full bg-emerald-50 text-jade border border-emerald-300";
        seriesStatusBadge.textContent = `${series.seasonLabel || "當季"}開放中`;
      } else {
        seriesStatusBadge.className = "text-[11px] font-black px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300";
        seriesStatusBadge.textContent = "🏛️ 休季典藏（暫停抽卡・一般卡仍可交換）";
      }

      collectionProgressEl.textContent = `已收集 ${prog.ownedRegular} / ${prog.regularTotal}`;
      if (prog.secretTotal === 0 || (!prog.secretUnlocked && !prog.allSecretOwned)) {
        secretProgressEl.classList.add("hidden");
      } else {
        secretProgressEl.classList.remove("hidden");
        if (prog.allSecretOwned) {
          secretProgressEl.className = "text-xs font-black text-amber-950 bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-200 px-3 py-1 rounded-full border border-amber-400 shadow-sm";
          secretProgressEl.textContent = "👑 全系列制霸・神秘典藏已收錄";
        } else {
          secretProgressEl.className = "text-xs font-black text-amber-900 bg-amber-50 px-3 py-1 rounded-full border border-amber-400";
          secretProgressEl.textContent = "✨ 神秘典藏卡已現身";
        }
      }

      const cardBackUrl = series.cardBackUrl || DEFAULT_CARD_BACK_URL;

      // 1. 神秘隱藏卡專屬置中舞台：未滿 12 張原本完全不出現；滿 12 張才出現在最上面正中間（翻面），抽中後顯示正圖！
      secretShowcaseEl.innerHTML = "";
      const showSecretStage = series.secretCards.length > 0 && (prog.secretUnlocked || prog.allSecretOwned);
      if (showSecretStage) {
        secretShowcaseEl.classList.remove("hidden");
        const showcaseRow = document.createElement("div");
        showcaseRow.className = "flex flex-wrap items-center justify-center gap-4 w-full";

        series.secretCards.forEach((sc) => {
          const count = Math.floor(Number(userCards[sc.id] || 0));
          const isOwned = count > 0;
          const fastSrc = getFastImageSrc(sc.imageUrl);

          const scWrap = document.createElement("div");
          scWrap.className = `w-44 sm:w-52 rounded-2xl overflow-hidden flex flex-col border-2 transition-all cursor-pointer secret-gold-glow ${
            isOwned
              ? "border-amber-400 bg-gradient-to-b from-amber-50 to-white hover:-translate-y-1"
              : "border-amber-400 bg-gradient-to-b from-slate-900 to-amber-950 hover:-translate-y-0.5"
          }`;

          scWrap.innerHTML = `
            <div class="w-full aspect-[3/4] relative overflow-hidden flex items-center justify-center bg-slate-950">
              ${
                isOwned
                  ? `<img src="${escapeHtml(fastSrc)}" alt="${escapeHtml(sc.name)}" loading="lazy" class="w-full h-full object-cover" />`
                  : `<div class="w-full h-full relative flex items-center justify-center">
                       <img src="${escapeHtml(getFastImageSrc(cardBackUrl))}" alt="神秘典藏卡背" loading="lazy" class="w-full h-full object-cover opacity-80" />
                       <div class="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-amber-950/35 to-amber-500/15 flex flex-col items-center justify-end p-3 text-center">
                         <span class="text-2xl mb-1">✨</span>
                         <span class="text-[11px] font-black text-amber-200 drop-shadow">神秘典藏卡已現身</span>
                         <span class="text-[10px] font-bold text-slate-200 mt-0.5">抽中即可揭開真身</span>
                       </div>
                     </div>`
              }
              <div class="absolute top-2 left-2">
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black shadow ${
                  isOwned ? "bg-amber-400 text-amber-950" : "bg-amber-500/90 text-slate-950"
                }">${isOwned ? "👑 神秘典藏" : "✨ 神秘卡"}</span>
              </div>
              ${isOwned ? `<span class="absolute top-2 right-2 px-2 py-0.5 bg-amber-500 text-slate-950 rounded-full text-[11px] font-black shadow">×${count}</span>` : ""}
            </div>
            <div class="p-2.5 text-center ${isOwned ? "bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50" : "bg-slate-900"}">
              <div class="font-mono text-[10px] font-bold ${isOwned ? "text-amber-700" : "text-amber-300/80"}">${escapeHtml(sc.id)}</div>
              <h4 class="font-black text-xs sm:text-sm truncate mt-0.5 ${isOwned ? "text-amber-950" : "text-amber-200"}">
                ${isOwned ? escapeHtml(sc.name) : "？？？神秘典藏卡"}
              </h4>
            </div>
          `;
          scWrap.onclick = () => openCardDetailModal(sc, series, count, prog);
          showcaseRow.appendChild(scWrap);
        });

        secretShowcaseEl.appendChild(showcaseRow);
      } else {
        secretShowcaseEl.classList.add("hidden");
      }

      // 2. 下方網格只渲染前 12 張一般卡（整齊 4×3 排列）
      series.regularCards.forEach((card) => {
        const count = Math.floor(Number(userCards[card.id] || 0));
        const isOwned = count > 0;
        const fastSrc = getFastImageSrc(card.imageUrl);

        const cardEl = document.createElement("div");
        cardEl.className = `rounded-2xl overflow-hidden flex flex-col border transition-all cursor-pointer ${
          isOwned
            ? "border-[#CFD9E7] bg-white hover:border-cinnabar hover:-translate-y-1 shadow-sm"
            : "border-[#E3EAF3] bg-[#F7F9FC] opacity-80 hover:opacity-100"
        }`;

        cardEl.innerHTML = `
          <div class="w-full aspect-[3/4] relative overflow-hidden flex items-center justify-center bg-slate-100">
            ${
              isOwned
                ? `<img src="${escapeHtml(fastSrc)}" alt="${escapeHtml(card.name)}" loading="lazy" class="w-full h-full object-cover" />`
                : `<div class="w-full h-full relative flex items-center justify-center bg-slate-900">
                     <img src="${escapeHtml(getFastImageSrc(cardBackUrl))}" alt="尚未獲得" loading="lazy" class="w-full h-full object-cover opacity-30 grayscale" />
                     <div class="absolute inset-0 flex flex-col items-center justify-center gap-1">
                       <span class="text-2xl opacity-80">🔒</span>
                       <span class="text-[10px] font-black text-slate-200 bg-slate-900/75 px-2 py-0.5 rounded-full">尚未獲得</span>
                     </div>
                   </div>`
            }
            ${
              isOwned
                ? `<span class="absolute top-2 right-2 px-2 py-0.5 bg-indigoInk/90 text-white rounded-full text-[11px] font-black shadow">×${count}</span>`
                : ""
            }
            <div class="absolute top-2 left-2">
              <span class="text-[10px] font-mono font-bold text-slate-100 bg-slate-900/65 px-2 py-0.5 rounded-full">${String(card.indexInSeries).padStart(2, "0")}/${String(series.regularCards.length).padStart(2, "0")}</span>
            </div>
          </div>

          <div class="p-2.5 sm:p-3 flex flex-col justify-between flex-grow">
            <div class="flex items-center justify-between gap-1">
              <span class="font-mono text-[10px] font-bold text-mutedText">${escapeHtml(card.id)}</span>
              ${count >= 2 ? `<span class="text-[10px] font-black text-amber-700">可換卡/換點</span>` : ""}
            </div>
            <h4 class="font-black text-xs sm:text-sm truncate mt-0.5 ${isOwned ? "text-indigoInk" : "text-slate-400"}">
              ${escapeHtml(card.name)}
            </h4>
          </div>
        `;

        cardEl.onclick = () => openCardDetailModal(card, series, count, prog);
        gridContainer.appendChild(cardEl);
      });
    }

    function openCardDetailModal(card, series, count, prog) {
      const isOwned = count > 0;
      const isSecret = Boolean(card.isSecret);
      const recyclePts = getRuleNum("card_recycle_points", 25);

      modalCardId.textContent = `${card.id} · ${series.category}`;
      if (isSecret) {
        modalCardBadge.textContent = isOwned ? "👑 神秘典藏卡" : "✨ 神秘典藏卡";
        modalCardBadge.className = "px-2.5 py-0.5 rounded-full text-[11px] font-black border bg-amber-500/20 border-amber-400 text-amber-300";
      } else {
        modalCardBadge.textContent = `一般卡 #${String(card.indexInSeries).padStart(2, "0")}`;
        modalCardBadge.className = "px-2.5 py-0.5 rounded-full text-[11px] font-black border bg-slate-800 border-slate-600 text-slate-200";
      }

      if (isOwned) {
        modalCardImg.src = getFastImageSrc(card.imageUrl);
        modalCardImg.classList.remove("hidden");
        modalCardPlaceholder.classList.add("hidden");
        modalCardCount.textContent = `持有 ×${count}`;
        modalCardCount.classList.remove("hidden");
        modalCardName.textContent = card.name;
        modalCardDesc.textContent = card.description || "一張值得珍藏的 GEPT 原創典藏卡！";
      } else {
        modalCardImg.classList.add("hidden");
        modalCardPlaceholder.classList.remove("hidden");
        modalCardCount.classList.add("hidden");
        modalCardName.textContent = isSecret ? "？？？神秘典藏卡" : card.name;
        modalCardLockNote.textContent = isSecret
          ? "已集滿本系列前 12 張！繼續抽卡就有機會揭開這張神秘典藏卡的真身。"
          : "尚未抽到此卡，累積測驗點數開卡包或向共學同學交換吧！";
        modalCardDesc.textContent = isSecret
          ? "神秘典藏卡無法透過交換取得，唯有親收集滿系列前 12 張後抽卡方能典藏。"
          : (card.description || "尚未解鎖介紹。");
      }

      modalCardCategory.textContent = `所屬系列：${series.category}${series.seasonLabel ? `（${series.seasonLabel}）` : ""}`;
      modalCardActions.innerHTML = "";

      if (isOwned && count >= 2) {
        const singleRecycleBtn = document.createElement("button");
        singleRecycleBtn.type = "button";
        singleRecycleBtn.className = "w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition cursor-pointer";
        singleRecycleBtn.textContent = `♻️ 回收 1 張多餘卡換回 +${recyclePts} 點（將保留 ${count - 1} 張）`;
        singleRecycleBtn.onclick = async () => {
          if (!confirm(`確定回收 1 張「${card.name}」換回 +${recyclePts} 點嗎？（回收後仍保有 ${count - 1} 張）`)) return;
          await performRecycle({ [card.id]: 1 });
          cardModal.classList.add("hidden");
        };
        modalCardActions.appendChild(singleRecycleBtn);
      }

      cardModal.classList.remove("hidden");
    }

    // ==================== 抽卡執行與 3D 翻牌舞台 ====================
    async function executeDraw({ drawCount, cost, noDuplicateInPack }) {
      if (isDrawing) return;
      if (userCoins < cost) {
        window.showToast?.(`點數不足！目前持有 ${userCoins} 點，本次需要 ${cost} 點。`, "warn");
        return;
      }

      const unlockNeed = getRuleNum("secret_card_unlock_count", 12);
      const secretWeight = getRuleNum("secret_card_weight", 5);
      const isEvent = activeDrawTarget.mode === "event";
      const weighted = buildWeightedDrawPool({
        mode: isEvent ? "event" : "season",
        eventCategory: activeDrawTarget.category,
        pools,
        userCards,
        unlockNeed,
        secretWeight
      });

      if (weighted.entries.length === 0) {
        window.showToast?.("目前此卡池沒有可抽取的卡牌，請稍後再試！", "warn");
        return;
      }

      const drawnCards = drawWeightedCards(weighted, drawCount, { noDuplicateInPack });
      if (drawnCards.length === 0) return;

      isDrawing = true;
      const prevCounts = {};
      drawnCards.forEach((c) => {
        prevCounts[c.id] = Math.floor(Number(userCards[c.id] || 0));
      });

      const nextUserCards = { ...userCards };
      drawnCards.forEach((c) => {
        nextUserCards[c.id] = Math.floor(Number(nextUserCards[c.id] || 0)) + 1;
      });
      const nextCoins = Math.max(0, userCoins - cost);

      try {
        if (currentLicenseKey && currentLicenseKey !== "GUEST" && currentLicenseKey !== "50TEST") {
          await db.ref(`licenses/${currentLicenseKey}`).update({
            coins: nextCoins,
            cards: nextUserCards
          });
        }
        if (store?.updateProfile) {
          await store.updateProfile((p) => {
            p.points = nextCoins;
            p.cards = { ...nextUserCards };
          });
        }

        userCoins = nextCoins;
        userCards = nextUserCards;
        lastDrawnCards = drawnCards;
        updateHeaderCoinsAndExcess();
        window.forceSyncHeaderFromStore?.();
        window.SoundFX?.playCoin?.();

        const drawnUrls = drawnCards.map((c) => c.imageUrl).filter(Boolean);
        cacheOwnedCardImages([DEFAULT_CARD_BACK_URL, ...drawnUrls]);

        playGachaSequence(drawnCards, prevCounts, isEvent ? activeDrawTarget.category : pools.seasonLabel);
      } catch (err) {
        console.error(err);
        window.showToast?.(`抽卡儲存失敗：${err.message}`, "error");
      } finally {
        isDrawing = false;
      }
    }

    function playGachaSequence(drawnCards, prevCounts, poolTitle) {
      clearGachaTimers();
      isCollecting = false;
      const isSingle = drawnCards.length === 1;

      gachaModal.classList.remove("hidden");
      gachaBagStage.classList.remove("hidden");
      gachaCardsStage.classList.add("hidden");
      gachaCardsStage.innerHTML = "";
      gachaCardsStage.className = isSingle
        ? "hidden flex justify-center"
        : "hidden grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5";

      gachaBagEmoji.textContent = isSingle ? "🎴" : "🎁";
      gachaBagLabel.textContent = isSingle ? "SINGLE DRAW" : "3-CARD PACK";
      gachaBagSub.textContent = `✨ 正在從「${poolTitle || "當季卡池"}」抽出 ${drawnCards.length} 張卡牌...`;
      gachaStageTitle.textContent = isSingle ? "🎴 單抽召喚中..." : "🎁 神秘三張卡包開啟中...";
      gachaStageHint.textContent = "幸運能量聚集完畢！";
      gachaFlipCounter.textContent = "";
      gachaFlipAllBtn.classList.add("hidden");
      gachaFinishBtn.disabled = true;
      gachaFinishBtn.textContent = "完成並收入圖鑑";

      const t1 = setTimeout(() => {
        gachaBagStage.classList.add("hidden");
        gachaCardsStage.classList.remove("hidden");
        gachaStageTitle.textContent = "✨ 點擊卡背揭曉你的新卡！";
        gachaStageHint.textContent = isSingle ? "翻開後可點擊放大檢視詳情" : "依序翻開 3 張卡，翻開後可點擊放大檢視";

        let flippedCount = 0;
        const flipOnlyTriggers = [];
        gachaFlipCounter.textContent = `已翻開：0 / ${drawnCards.length}`;
        if (drawnCards.length > 1) gachaFlipAllBtn.classList.remove("hidden");

        drawnCards.forEach((card, idx) => {
          const isNew = (prevCounts[card.id] || 0) === 0;
          const isSecret = Boolean(card.isSecret);
          const seriesObj = seriesList.find((s) => s.category === card.category);
          const backUrl = seriesObj?.cardBackUrl || DEFAULT_CARD_BACK_URL;

          const slot = document.createElement("div");
          slot.className = `${isSingle ? "w-56 sm:w-64" : "w-full"} flex flex-col items-center space-y-2 gacha-card-enter opacity-0`;
          slot.style.animationDelay = `${idx * 140}ms`;

          slot.innerHTML = `
            <div class="flip-scene w-full aspect-[3/4] cursor-pointer">
              <div class="flip-inner">
                <!-- 卡背 -->
                <div class="flip-face rounded-2xl overflow-hidden border-2 ${isSecret ? "border-amber-400" : "border-indigo-400/70"} shadow-xl bg-slate-950 relative">
                  <img src="${escapeHtml(getFastImageSrc(backUrl))}" alt="卡背" class="w-full h-full object-cover" />
                  <div class="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent flex items-end justify-center pb-3">
                    <span class="px-3 py-1 rounded-full bg-amber-500/90 text-slate-950 text-[11px] font-black shadow">點擊翻開</span>
                  </div>
                </div>
                <!-- 卡面 -->
                <div class="flip-face flip-front rounded-2xl overflow-hidden border-2 ${isSecret ? "border-amber-400 secret-gold-glow" : "border-slate-500"} shadow-xl bg-slate-950 relative">
                  <img src="${escapeHtml(getFastImageSrc(card.imageUrl))}" alt="${escapeHtml(card.name)}" class="w-full h-full object-cover" />
                  <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-black shadow ${
                    isSecret ? "bg-amber-400 text-slate-950" : isNew ? "bg-emerald-500 text-white" : "bg-slate-900/85 text-amber-300"
                  }">${isSecret ? "👑 隱藏卡！" : isNew ? "✨ NEW" : "重複 (+1)"}</span>
                  <div class="absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-950 via-slate-950/75 to-transparent p-2.5 text-left">
                    <p class="text-[10px] text-amber-300 font-bold truncate">${escapeHtml(card.category)} · ${escapeHtml(card.id)}</p>
                    <p class="text-xs sm:text-sm font-black text-white truncate">${escapeHtml(card.name)}</p>
                  </div>
                </div>
              </div>
            </div>
            <span class="gacha-fly-badge opacity-0 text-[11px] font-black text-emerald-400 transition">✔ 已收入圖鑑</span>
          `;

          const flipInner = slot.querySelector(".flip-inner");
          let hasFlipped = false;

          const flipOnly = () => {
            if (isCollecting || hasFlipped) return;
            hasFlipped = true;
            flipInner.classList.add("is-flipped");
            flippedCount += 1;
            gachaFlipCounter.textContent = `已翻開：${flippedCount} / ${drawnCards.length}`;
            if (isSecret) window.SoundFX?.playVictory?.();
            else window.SoundFX?.playTap?.();

            if (flippedCount === drawnCards.length) {
              gachaFinishBtn.disabled = false;
              gachaFlipAllBtn.classList.add("hidden");
              const hasSecret = drawnCards.some((c) => c.isSecret);
              gachaStageTitle.textContent = hasSecret ? "👑 奇蹟降臨！抽到神秘典藏卡！" : "🎉 全部揭曉完成！";
            }
          };

          const doClickCard = () => {
            if (isCollecting) return;
            if (!hasFlipped) {
              flipOnly();
            } else {
              const sObj = seriesList.find((s) => s.category === card.category) || { category: card.category, regularCards: [], secretCards: [] };
              const prog = getSeriesProgress(sObj, userCards, getRuleNum("secret_card_unlock_count", 12));
              openCardDetailModal(card, sObj, Number(userCards[card.id] || 0), prog);
            }
          };

          slot.querySelector(".flip-scene").onclick = doClickCard;
          flipOnlyTriggers.push(flipOnly);
          gachaCardsStage.appendChild(slot);
        });

        gachaFlipAllBtn.onclick = () => {
          flipOnlyTriggers.forEach((fn) => fn());
        };
      }, 900);

      gachaTimers.push(t1);
    }

    gachaFinishBtn.onclick = () => {
      if (isCollecting) return;
      isCollecting = true;
      gachaFinishBtn.disabled = true;
      gachaFinishBtn.textContent = "收進圖鑑中...";

      const slots = Array.from(gachaCardsStage.children);
      slots.forEach((slot, idx) => {
        const t = setTimeout(() => {
          const badge = slot.querySelector(".gacha-fly-badge");
          if (badge) badge.classList.remove("opacity-0");
          slot.classList.remove("gacha-card-enter");
          slot.classList.add("gacha-card-collect");
        }, idx * 180);
        gachaTimers.push(t);
      });

      const tDone = setTimeout(() => {
        gachaModal.classList.add("hidden");
        isCollecting = false;
        // 抽完後自動切到第一張抽到卡片的系列，讓孩子馬上看進度條變化！
        const firstCat = lastDrawnCards[0]?.category;
        if (firstCat && seriesList.some((s) => s.category === firstCat)) {
          activeScope = "current";
          activeSeriesCategory = firstCat;
        }
        rebuildCatalogAndPools();
      }, 900);
      gachaTimers.push(tDone);
    };

    // ==================== ♻️ 多餘重複卡半價回收 ====================
    function renderRecycleModal() {
      const recyclePts = getRuleNum("card_recycle_points", 25);
      recycleRuleNote.textContent = `每張多餘重複卡可半價換回 +${recyclePts} 點（每種卡牌自動保留至少 1 張）`;
      const { items } = computeExcessStats();

      recycleListContainer.innerHTML = "";
      if (items.length === 0) {
        recycleListContainer.innerHTML = `<p class="text-center text-xs font-bold text-mutedText py-8">目前沒有擁有 2 張以上的重複卡可以回收喔！</p>`;
      } else {
        items.forEach((it) => {
          const sel = Math.max(0, Math.min(it.maxRecycle, Number(recycleDraft[it.id] || 0)));
          const row = document.createElement("div");
          row.className = "flex items-center justify-between gap-3 p-2.5 rounded-xl border border-[#E3EAF3] bg-[#FAFBFD]";
          row.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0">
              <img src="${escapeHtml(getFastImageSrc(it.card.imageUrl))}" alt="${escapeHtml(it.card.name)}" class="w-10 h-13 object-cover rounded-lg border border-slate-200 shrink-0" />
              <div class="min-w-0">
                <div class="text-xs font-black text-indigoInk truncate">${escapeHtml(it.card.name)} ${it.card.isSecret ? `<span class="text-amber-600">👑</span>` : ""}</div>
                <div class="text-[11px] font-bold text-mutedText">${escapeHtml(it.series.category)} · 持有 ${it.owned} 張（最多回收 ${it.maxRecycle} 張）</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-act="dec" class="w-7 h-7 rounded-lg bg-white border border-slate-300 font-black text-xs text-indigoInk cursor-pointer">−</button>
              <span class="w-7 text-center text-xs font-black text-cinnabar">${sel}</span>
              <button type="button" data-act="inc" class="w-7 h-7 rounded-lg bg-white border border-slate-300 font-black text-xs text-indigoInk cursor-pointer">＋</button>
            </div>
          `;
          row.querySelector('[data-act="dec"]').onclick = () => {
            recycleDraft[it.id] = Math.max(0, sel - 1);
            renderRecycleModal();
          };
          row.querySelector('[data-act="inc"]').onclick = () => {
            recycleDraft[it.id] = Math.min(it.maxRecycle, sel + 1);
            renderRecycleModal();
          };
          recycleListContainer.appendChild(row);
        });
      }

      const totalSelected = Object.values(recycleDraft).reduce((s, n) => s + Math.max(0, Number(n || 0)), 0);
      const totalGain = totalSelected * recyclePts;
      recycleSummaryText.textContent = `已選取 ${totalSelected} 張 ＝ 換回 +${totalGain} 點`;
      recycleConfirmBtn.disabled = totalSelected === 0;
      recycleConfirmBtn.textContent = totalSelected > 0 ? `確認回收換回 +${totalGain} 點` : "確認回收換點";
    }

    async function performRecycle(planMap) {
      const recyclePts = getRuleNum("card_recycle_points", 25);
      const nextCards = { ...userCards };
      let totalRecycled = 0;

      Object.entries(planMap || {}).forEach(([id, rawQty]) => {
        const cur = Math.floor(Number(nextCards[id] || 0));
        const maxAllowed = Math.max(0, cur - 1);
        const qty = Math.min(maxAllowed, Math.max(0, Math.floor(Number(rawQty || 0))));
        if (qty > 0) {
          nextCards[id] = cur - qty;
          totalRecycled += qty;
        }
      });

      if (totalRecycled <= 0) return;
      const gainPoints = totalRecycled * recyclePts;
      const nextCoins = userCoins + gainPoints;

      try {
        if (currentLicenseKey && currentLicenseKey !== "GUEST" && currentLicenseKey !== "50TEST") {
          await db.ref(`licenses/${currentLicenseKey}`).update({
            coins: nextCoins,
            cards: nextCards
          });
        }
        if (store?.updateProfile) {
          await store.updateProfile((p) => {
            p.points = nextCoins;
            p.cards = { ...nextCards };
          });
        }
        userCoins = nextCoins;
        userCards = nextCards;
        window.SoundFX?.playCoin?.();
        window.forceSyncHeaderFromStore?.();
        window.showToast?.(`♻️ 已回收 ${totalRecycled} 張重複卡，換回 +${gainPoints} 點！`, "success");
        rebuildCatalogAndPools();
      } catch (err) {
        window.showToast?.(`回收失敗：${err.message}`, "error");
      }
    }

    container.querySelector("#open-recycle-btn").onclick = () => {
      recycleDraft = {};
      renderRecycleModal();
      recycleModal.classList.remove("hidden");
    };
    container.querySelector("#recycle-select-all-btn").onclick = () => {
      const { items } = computeExcessStats();
      recycleDraft = {};
      items.forEach((it) => {
        if (!it.card.isSecret) recycleDraft[it.id] = it.maxRecycle;
      });
      renderRecycleModal();
    };
    container.querySelector("#recycle-clear-btn").onclick = () => {
      recycleDraft = {};
      renderRecycleModal();
    };
    recycleConfirmBtn.onclick = async () => {
      const plan = { ...recycleDraft };
      closeRecycleModal();
      await performRecycle(plan);
    };

    // ==================== 載入雲端資料與初始化 ====================
    async function loadUserData() {
      const storeProfile = store?.getState?.()?.profile;
      userCoins = Number(storeProfile?.points ?? 0);
      userCards = { ...(storeProfile?.cards || {}) };

      if (currentLicenseKey && currentLicenseKey !== "GUEST" && currentLicenseKey !== "50TEST") {
        try {
          const licSnap = await db.ref(`licenses/${currentLicenseKey}`).once("value");
          const licData = licSnap.val() || {};
          if (typeof licData.coins === "number") userCoins = Number(licData.coins);
          if (licData.cards && typeof licData.cards === "object") {
            userCards = { ...licData.cards };
          } else {
            // 若雲端管理員已清空舊版卡牌，遵循雲端空物件
            userCards = {};
          }
          if (store?.updateProfile) {
            await store.updateProfile((p) => {
              p.points = userCoins;
              p.cards = { ...userCards };
            });
          }
        } catch (err) {
          console.warn("[Card] 讀取雲端個人卡牌失敗，改用本機快取:", err);
        }
      }
    }

    async function loadCatalogAndSets() {
      const cachedVer = readJsonCache(CARDS_VER_CACHE_KEY) || {};
      const cachedMeta = readJsonCache(CARDS_META_CACHE_KEY);
      const cachedSets = readJsonCache(CARD_SETS_CACHE_KEY);

      if (cachedMeta && Object.keys(cachedMeta).length > 0) {
        allCardsMeta = cachedMeta;
        cardSetsMap = cachedSets || {};
        rebuildCatalogAndPools();
      }

      try {
        const verSnap = await db.ref("meta/versions").once("value");
        const remoteVer = verSnap.val() || {};
        const needMeta = !cachedMeta || Number(remoteVer.cards_meta || 0) !== Number(cachedVer.cards_meta || -1);
        const needSets = !cachedSets || Number(remoteVer.card_sets || 0) !== Number(cachedVer.card_sets || -1);

        const fetches = [];
        if (needMeta) fetches.push(db.ref("cards_meta").once("value").then((s) => ({ type: "meta", val: s.val() || {} })));
        if (needSets) fetches.push(db.ref("game_config/card_sets").once("value").then((s) => ({ type: "sets", val: s.val() || {} })));

        if (fetches.length > 0) {
          const results = await Promise.all(fetches);
          results.forEach((r) => {
            if (r.type === "meta") {
              allCardsMeta = r.val;
              writeJsonCache(CARDS_META_CACHE_KEY, allCardsMeta);
            }
            if (r.type === "sets") {
              cardSetsMap = r.val;
              writeJsonCache(CARD_SETS_CACHE_KEY, cardSetsMap);
            }
          });
          writeJsonCache(CARDS_VER_CACHE_KEY, {
            cards_meta: Number(remoteVer.cards_meta || Date.now()),
            card_sets: Number(remoteVer.card_sets || Date.now())
          });
        }
      } catch (err) {
        console.warn("[Card] 同步雲端圖鑑設定失敗:", err);
      }
    }

    try {
      await Promise.all([loadUserData(), loadCatalogAndSets()]);
      rebuildCatalogAndPools();

      // 只預載目前顯示的這 13 張圖片（＋卡背）的本機快取，省流量不卡頓
      const activeSeries = seriesList.find((s) => s.category === activeSeriesCategory);
      const previewUrls = [DEFAULT_CARD_BACK_URL];
      if (activeSeries) {
        if (activeSeries.cardBackUrl) previewUrls.push(activeSeries.cardBackUrl);
        activeSeries.cards.forEach((c) => {
          if (Number(userCards[c.id] || 0) > 0 && c.imageUrl) previewUrls.push(c.imageUrl);
        });
      }
      const hydrated = await hydrateCachedImages(previewUrls);
      if (hydrated) renderActiveSeriesGrid();
    } catch (err) {
      gridContainer.innerHTML = `<p class="text-cinnabar text-center col-span-full py-8 font-bold">載入卡牌工坊失敗：${escapeHtml(err.message)}</p>`;
    }

    // 監聽 UserStore 變化（切換帳號、抽卡/練習點數變更、規則即時更新）
    let unsubscribeStore = null;
    if (store?.subscribe) {
      unsubscribeStore = store.subscribe(async (eventName, { userId, profile }) => {
        if (eventName === "init") return;
        if (eventName === "rules:updated") {
          renderPoolStudio();
          renderActiveSeriesGrid();
          return;
        }
        if (userId && userId !== currentLicenseKey) {
          currentLicenseKey = userId;
          await loadUserData();
          rebuildCatalogAndPools();
          return;
        }
        if (profile) {
          let changed = false;
          if (typeof profile.points === "number" && profile.points !== userCoins) {
            userCoins = Number(profile.points);
            changed = true;
          }
          if (profile.cards && typeof profile.cards === "object") {
            const nextStr = JSON.stringify(profile.cards);
            if (nextStr !== JSON.stringify(userCards)) {
              userCards = { ...profile.cards };
              changed = true;
            }
          }
          if (changed) {
            updateHeaderCoinsAndExcess();
            renderPoolStudio();
            renderSeriesTabs();
            renderActiveSeriesGrid();
          }
        }
      });
    }

    return () => {
      clearGachaTimers();
      if (typeof unsubscribeStore === "function") unsubscribeStore();
    };
  }
};

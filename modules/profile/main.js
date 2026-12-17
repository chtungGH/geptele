// modules/profile/main.js
// 個人資料頁（完全比照成語網頁之區塊出現順序與可折疊設計）：
// 1. Hero Banner
// 2. 每日簽到月曆（左）＋ 個人專屬頭像（右）並排（常駐展開）
// 3. 個人偏好與預設發音設定（可折疊，預設收合）
// 4. 題庫設定（全系統題庫 ＋ 自訂題庫）（可折疊，預設收合）
// 5. 學習進度與卡牌收藏摘要（可折疊，預設收合）
// 6. 常見問題（FAQ）與意見回饋（可折疊，預設收合）

import { DB_PATHS, getFirebaseDb, escapeHtml } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { fetchVersionedData } from "../../assets/js/localCache.js?v=20261212a";
import { renderAvatarSection, bindAvatarSection } from "./avatar.js?v=20261212a";
import { renderThemePickerSection, bindThemePickerSection } from "./themePicker.js?v=20261212a";
import { renderCheckinSection, bindCheckinSection } from "./checkin.js?v=20261212a";
import { renderProgressSection, bindProgressSection } from "./progress.js?v=20261212a";
import { renderWordMasterySection, bindWordMasterySection } from "./wordMasteryPanel.js?v=20261217d";
import { renderCardsSummarySection, bindCardsSummarySection } from "./cardsSummary.js?v=20261212a";
import { FAQ_ITEMS, renderFaqSection, renderFeedbackCardHtml } from "./legalFeedback.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  loadWordMasteryState,
  getCachedMastery,
  getCachedConfig,
  loadSharedWordBank
} from "../../assets/js/wordMastery.js?v=20261212a";
import { loadWrongBook, openWrongBookModal } from "../../assets/js/wrongBook.js?v=20261212a";

export default {
  id: "profile",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;

    let currentLicenseKey = String(
      (store?.getState?.()?.userId && store.getState().userId !== "GUEST"
        ? store.getState().userId
        : localStorage.getItem("boshen_license_key")) || "50TEST"
    ).trim().toUpperCase();

    const initialMasteryConfig = getCachedConfig(currentLicenseKey);
    let state = {
      licenseKey: currentLicenseKey,
      userData: {},
      totalMetaCards: 0,
      avatars: [],
      wordMastery: getCachedMastery(currentLicenseKey),
      wordMasteryByLibrary: { [SYSTEM_LIBRARY_ID]: getCachedMastery(currentLicenseKey) },
      masteryThreshold: initialMasteryConfig.systemThreshold,
      wordMasteryConfig: initialMasteryConfig
    };

    // 記錄各可折疊區的展開狀態（預設全部收合以節省空間，比照成語網頁）
    const foldState = {
      prefs: false,
      library: false,
      stats: false,
      faq: false
    };

    const renderFoldHeader = (key, iconCls, title, subtitle, pillText, tone = "indigo") => {
      const open = Boolean(foldState[key]);
      const pillTone = tone === "emerald"
        ? "bg-emerald-50 group-hover:bg-emerald-100 text-jade border-emerald-300"
        : tone === "amber"
          ? "bg-amber-50 group-hover:bg-amber-100 text-amber-900 border-amber-300"
          : "bg-indigo-50 group-hover:bg-indigo-100 text-indigoInk border-indigo-200";
      return `
        <button type="button" data-fold-toggle="${key}" aria-expanded="${open ? "true" : "false"}" class="w-full flex flex-wrap items-center justify-between gap-3 text-left cursor-pointer group">
          <div class="min-w-0 flex-1">
            <h2 class="font-serif font-black ui-section-title text-indigoInk flex items-center gap-2">
              <i class="${iconCls}"></i> ${title}
            </h2>
            <p class="ui-desc text-mutedText mt-0.5">${subtitle}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span data-fold-pill="${key}" class="px-3 py-1.5 rounded-xl text-xs font-black border transition ${pillTone}">
              ${open ? "收合區塊" : pillText}
            </span>
            <span class="w-8 h-8 rounded-xl bg-white border border-[#CFD9E7] text-indigoInk flex items-center justify-center transition">
              <i data-fold-chevron="${key}" class="fa-solid fa-chevron-down text-xs transition-transform duration-200 ${open ? "rotate-180" : ""}"></i>
            </span>
          </div>
        </button>
      `;
    };

    container.innerHTML = `
      <div class="space-y-5 pb-10 animate-fade-in">
        <!-- 1. 個人資料 Hero Banner -->
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-profile.jpg" alt="個人學習書桌插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-6 sm:px-9 sm:py-7 max-w-2xl">
            <div class="flex items-center gap-2 mb-2.5">
              <span class="seal-stamp text-xs px-2.5 py-0.5">個人資料中心</span>
              <span class="text-xs font-bold text-mutedText">序號：<strong class="font-mono text-indigoInk">${escapeHtml(currentLicenseKey)}</strong></span>
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              個人資料與學習設定
            </h1>
            <p class="ui-desc text-mutedText mt-2 max-w-lg leading-relaxed">
              在此完成每日簽到、更換頭像、設定預設語速與發音偏好，並管理全系統題庫、自訂題庫與錯題本。
            </p>
          </div>
        </section>

        <!-- 2. 每日簽到月曆（左）＋ 個人專屬頭像（右）並排（比照成語網頁） -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div id="slot-checkin" class="lg:col-span-5"></div>
          <div id="slot-avatar" class="lg:col-span-7"></div>
        </div>

        <!-- 3. 個人偏好與預設發音設定（可折疊，預設收合） -->
        <section class="academy-card p-5 sm:p-6">
          ${renderFoldHeader("prefs", "fa-solid fa-sliders text-gilded", "個人偏好與預設發音設定", "預設英文朗讀語速（0.7x～1.3x）、預設發音開關、口音、音效風格、主題與字體大小", "展開設定", "indigo")}
          <div data-fold-body="prefs" class="hidden pt-4 mt-4 border-t border-[#E9EFF6] animate-fade-in">
            <div id="slot-theme"></div>
          </div>
        </section>

        <!-- 4. 題庫設定：全系統題庫 ＋ 自訂題庫 ＋ 錯題本（可折疊，預設收合） -->
        <section class="academy-card p-5 sm:p-6">
          ${renderFoldHeader("library", "fa-solid fa-layer-group text-jade", "題庫設定（全系統題庫・自訂題庫・錯題本）", "每個題庫獨立計算熟練次數與門檻；可建立最多 10 組自訂題庫、檢視／列印個人錯題本與 A4 單字清單", "展開設定", "emerald")}
          <div data-fold-body="library" class="hidden pt-4 mt-4 border-t border-[#E9EFF6] animate-fade-in">
            <div id="slot-word-mastery"></div>
          </div>
        </section>

        <!-- 5. 學習進度與卡牌收藏摘要（可折疊，預設收合） -->
        <section class="academy-card p-5 sm:p-6">
          ${renderFoldHeader("stats", "fa-solid fa-chart-simple text-indigoLight", "學習進度與卡牌收藏摘要", "查看各單元累計練習題數、持有積點與卡牌圖鑑解鎖進度", "展開查看", "indigo")}
          <div data-fold-body="stats" class="hidden pt-4 mt-4 border-t border-[#E9EFF6] space-y-5 animate-fade-in">
            <div id="slot-cards-summary"></div>
            <div id="slot-progress"></div>
          </div>
        </section>

        <!-- 6. 常見問題（FAQ，獨立卡片、預設收合，比照成語網頁） -->
        <section id="p-faq-card" class="academy-card p-5 sm:p-6 border-2 border-amber-200/80 bg-gradient-to-br from-white to-amber-50/35">
          ${renderFoldHeader("faq", "fa-solid fa-circle-question text-amber-600", "常見問題（FAQ）", "方案價格表、購買須知、退費政策、帳號同步、題庫設定、發音介面、遊戲共學與卡牌等常見說明", `展開查看（${FAQ_ITEMS.length} 則）`, "amber")}
          <div data-fold-body="faq" class="hidden pt-4 mt-4 border-t border-amber-200/70 animate-fade-in">
            <div id="slot-faq"></div>
          </div>
        </section>

        <!-- 7. 意見回饋與題庫勘誤（最底部獨立常駐卡片，比照成語網頁） -->
        ${renderFeedbackCardHtml()}
      </div>
    `;

    // 綁定四個可折疊區塊展開／收合
    const defaultPillLabels = {
      prefs: "展開設定",
      library: "展開設定",
      stats: "展開查看",
      faq: `展開查看（${FAQ_ITEMS.length} 則）`
    };

    container.querySelectorAll("[data-fold-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-fold-toggle");
        if (!key) return;
        foldState[key] = !foldState[key];
        const open = foldState[key];
        const body = container.querySelector(`[data-fold-body="${key}"]`);
        const pill = container.querySelector(`[data-fold-pill="${key}"]`);
        const chev = container.querySelector(`[data-fold-chevron="${key}"]`);
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        if (body) body.classList.toggle("hidden", !open);
        if (pill) pill.textContent = open ? "收合區塊" : (defaultPillLabels[key] || "展開");
        if (chev) chev.classList.toggle("rotate-180", open);
        window.SoundFX?.playTap?.();
      };
    });

    function pushTopBarNow() {
      if (store && typeof window.forceSyncHeaderFromStore === "function") {
        window.forceSyncHeaderFromStore();
      }
    }

    function refreshAllSubmodules() {
      renderCheckinSection(container.querySelector("#slot-checkin"), state);
      renderAvatarSection(container.querySelector("#slot-avatar"), state);
      renderThemePickerSection(container.querySelector("#slot-theme"), state);
      renderWordMasterySection(container.querySelector("#slot-word-mastery"), state);
      renderCardsSummarySection(container.querySelector("#slot-cards-summary"), state);
      renderProgressSection(container.querySelector("#slot-progress"), state);
      renderFaqSection(container.querySelector("#slot-faq"));
      bindAllSubmodules();
    }

    const ctx = {
      db,
      store,
      getState: () => state,
      pushTopBarNow,
      refreshAllSubmodules,
      updateUserData: async (patch = {}) => {
        state.userData = { ...state.userData, ...patch };
        if (store) {
          await store.updateProfile((p) => {
            if (patch.points !== undefined) p.points = Number(patch.points);
            if (patch.avatarId !== undefined) p.avatarId = patch.avatarId;
            if (patch.avatarUrl !== undefined) p.avatarUrl = patch.avatarUrl;
            if (patch.streak !== undefined) p.streak = Number(patch.streak);
            if (patch.lastCheckinDate !== undefined) p.lastCheckinDate = patch.lastCheckinDate;
            if (patch.checkinHistory !== undefined) p.checkinHistory = patch.checkinHistory;
          });
        }
        refreshAllSubmodules();
        pushTopBarNow();
      },
      switchLicenseKey: async (nextKey) => {
        const cleanKey = String(nextKey || "").trim().toUpperCase();
        if (!cleanKey) return;
        currentLicenseKey = cleanKey;
        state.licenseKey = cleanKey;
        localStorage.setItem("boshen_license_key", cleanKey);
        if (store) await store.switchUser(cleanKey);
        await loadAllData();
      },
      openWrongBook: async () => {
        const limits = window.AccessGate?.getAccessLimits?.();
        const [words, wrongBook] = await Promise.all([
          loadSharedWordBank(db, { trialOnly: Boolean(limits?.isTrial), limit: limits?.wordLimit || 50 }),
          loadWrongBook(currentLicenseKey, db)
        ]);
        openWrongBookModal({ uid: currentLicenseKey, db, wordList: words, wrongBook });
      }
    };

    function bindAllSubmodules() {
      bindCheckinSection(container.querySelector("#slot-checkin"), ctx);
      bindAvatarSection(container.querySelector("#slot-avatar"), ctx);
      bindThemePickerSection(container.querySelector("#slot-theme"), state, ctx);
      bindWordMasterySection(container.querySelector("#slot-word-mastery"), state, ctx);
      bindCardsSummarySection(container.querySelector("#slot-cards-summary"), ctx);
      bindProgressSection(container.querySelector("#slot-progress"), ctx);
    }

    async function loadAllData() {
      try {
        if (store) {
          await store.initFirebase({ compatDb: db }).catch(() => {});
          if (store.getState().userId !== currentLicenseKey) {
            await store.switchUser(currentLicenseKey);
          }
        }

        const isTrial = currentLicenseKey === "50TEST" || currentLicenseKey === "GUEST";
        const [licSnap, cardsMeta, avatarsVal, masteryState] = await Promise.all([
          (!isTrial && db) ? db.ref(`${DB_PATHS.LICENSES}/${currentLicenseKey}`).once("value").catch(() => null) : Promise.resolve(null),
          fetchVersionedData(db, { cacheKey: "cards_meta_v1", versionKey: "cards_meta", dbPath: DB_PATHS.CARDS_META }).catch(() => null),
          fetchVersionedData(db, { cacheKey: "avatars_v1", versionKey: "avatars", dbPath: DB_PATHS.AVATARS }).catch(() => null),
          loadWordMasteryState(currentLicenseKey, db, { forceRemote: true }).catch(() => null)
        ]);

        const licData = licSnap?.exists?.() ? (licSnap.val() || {}) : {};
        const storeProfile = store?.getState?.()?.profile || {};

        state.userData = {
          ...licData,
          ...storeProfile,
          points: Number(storeProfile.points ?? licData.coins ?? 0),
          coins: Number(storeProfile.points ?? licData.coins ?? 0),
          cards: { ...(licData.cards || {}), ...(storeProfile.cards || {}) },
          streak: Number(licData.streak ?? storeProfile.streak ?? 0),
          streakShields: Number(licData.streakShields ?? storeProfile.streakShields ?? 0),
          latestLoginDate: licData.latestLoginDate || licData.lastCheckinDate || storeProfile.lastCheckinDate || "",
          checkinHistory: licData.checkinHistory || storeProfile.checkinHistory || {},
          avatarId: licData.avatarId || storeProfile.avatarId || "",
          avatarUrl: licData.avatarUrl || storeProfile.avatarUrl || ""
        };

        state.totalMetaCards = cardsMeta && typeof cardsMeta === "object" ? Object.keys(cardsMeta).length : 0;

        if (avatarsVal && typeof avatarsVal === "object") {
          state.avatars = Object.entries(avatarsVal)
            .map(([id, v]) => (v && typeof v === "object" ? { id, ...v } : null))
            .filter(Boolean);
        }

        if (masteryState) {
          state.wordMastery = masteryState.masteryMap;
          state.wordMasteryByLibrary = masteryState.masteryByLibrary;
          state.wordMasteryConfig = masteryState.config;
          state.masteryThreshold = masteryState.config.systemThreshold;
        }

        refreshAllSubmodules();
        pushTopBarNow();
      } catch (err) {
        console.error("[Profile] 同步失敗:", err);
        window.showToast?.("部分資料同步失敗，已顯示本機快取", "warn");
      }
    }

    refreshAllSubmodules();
    await loadAllData();
  }
};

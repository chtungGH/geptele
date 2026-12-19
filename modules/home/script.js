// modules/home/script.js
// GEPT Oxford Club — 英倫牛津學院首頁：Hero Banner ＋ 學習書架（全系統題庫熟練進度）＋ 錯題提醒與布告欄

import {
  DB_PATHS,
  getFirebaseDb,
  escapeHtml,
  normalizeImageUrl
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { fetchVersionedData } from "../../assets/js/localCache.js?v=20261212a";
import { getAccessLimits, openUpgradeGate, getLicenseExpiryInfo } from "../../assets/js/accessGate.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  loadWordMasteryState,
  loadSharedWordBank,
  getMasterySummary,
  getLibraryMasteryMap,
  getLibraryMeta
} from "../../assets/js/wordMastery.js?v=20261212a";
import {
  POOL_RECOGNITION,
  POOL_SPELLING,
  loadWrongBook,
  getWrongPoolCount,
  openWrongBookModal
} from "../../assets/js/wrongBook.js?v=20261212a";

function getTodayStr() {
  const dt = new Date();
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function formatDateLabel(rawDate) {
  if (!rawDate) return "";
  if (typeof rawDate === "number") {
    const dt = new Date(rawDate);
    if (!Number.isNaN(dt.getTime())) {
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    }
  }
  return String(rawDate).trim();
}

export default {
  id: "home",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const snap = store?.getState?.() || { userId: "50TEST", profile: {} };
    const uid = snap.userId || "50TEST";
    const profile = snap.profile || {};
    const limits = getAccessLimits();
    const expiryInfo = getLicenseExpiryInfo();

    const cardsObj = profile.cards || {};
    const uniqueCards = Object.values(cardsObj).filter((n) => Number(n || 0) > 0).length;
    const totalPractice = Number(profile.practiceStats?.totalCount || 0);
    const points = Number(profile.points || 0);
    const displayName = String(profile.name || "").trim() || (uid === "50TEST" ? "試用學員" : uid);

    container.innerHTML = `
      <div class="space-y-6 pb-8 animate-fade-in">
        <!-- 英倫牛津學院 Hero Banner -->
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-home.jpg" alt="GEPT Oxford Club 插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-6 sm:px-9 sm:py-7 max-w-2xl">
            <div class="flex flex-wrap items-center gap-2 mb-2.5">
              <span class="seal-stamp text-xs px-2.5 py-0.5">智柏數位教育｜GEPT 初級英檢學院</span>
              <span class="text-xs font-bold text-mutedText">
                歡迎回來，<strong class="text-indigoInk">${escapeHtml(displayName)}</strong>！
              </span>
              ${expiryInfo.hasExpiry ? `
                <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/85 border border-[#CFD9E7] text-indigoInk">
                  效期至 ${escapeHtml(expiryInfo.expireDate)}
                </span>
              ` : ""}
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              聽發音、練題庫，每天輕鬆累積英檢單字力
            </h1>
            <p class="ui-desc text-mutedText mt-2 max-w-lg leading-relaxed">
              支援多段語速自然英文朗讀與「全系統題庫／自訂題庫」分組練習，準備全民英檢或學校段考都能精準複習。
            </p>
            <div class="flex flex-wrap items-center gap-3 mt-5">
              <button type="button" id="home-go-lobby" class="px-5 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
                <i class="fa-solid fa-graduation-cap mr-1.5"></i>前往測驗大廳
              </button>
              <button type="button" id="home-go-profile" class="px-4 py-2.5 rounded-xl bg-white/95 hover:bg-paperDark text-indigoInk border border-[#CFD9E7] font-black text-sm shadow-sm transition cursor-pointer">
                <i class="fa-solid fa-calendar-check text-jade mr-1.5"></i>每日簽到
              </button>
              ${limits.isTrial ? `
                <button type="button" id="home-upgrade-btn" class="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigoInk font-black text-sm shadow-sm transition cursor-pointer">
                  <i class="fa-solid fa-key mr-1"></i>輸入序號解鎖全庫
                </button>
              ` : ""}
            </div>
          </div>
        </section>

        <!-- 不對稱雙欄書桌 -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- 左欄 (7/12)：學習書架與全系統題庫熟練總覽 -->
          <div class="lg:col-span-7 space-y-5">
            <section class="academy-card p-5 sm:p-6 space-y-5">
              <div class="pb-3 border-b border-[#E9EFF6]">
                <h2 class="font-serif ui-section-title font-black text-indigoInk flex items-center gap-2">
                  <i class="fa-solid fa-book-bookmark text-cinnabar"></i>我的單字成長書架
                </h2>
                <p class="text-xs text-mutedText mt-0.5">全系統題庫熟練總覽與個人學習進度</p>
              </div>

              <!-- 精簡數據條 -->
              <div class="grid grid-cols-3 gap-3 text-center">
                <div class="p-3 rounded-2xl bg-paperDark/65 border border-[#D8E0EB]">
                  <div class="text-[11px] font-bold text-mutedText">目前點數</div>
                  <div class="text-xl font-black text-indigoInk mt-0.5">${points}</div>
                </div>
                <div class="p-3 rounded-2xl bg-paperDark/65 border border-[#D8E0EB]">
                  <div class="text-[11px] font-bold text-mutedText">收藏卡牌</div>
                  <div class="text-xl font-black text-jade mt-0.5" id="home-cards-stat">${uniqueCards} <span class="text-xs font-bold text-mutedText">種</span></div>
                </div>
                <div class="p-3 rounded-2xl bg-paperDark/65 border border-[#D8E0EB]">
                  <div class="text-[11px] font-bold text-mutedText">累計練習</div>
                  <div class="text-xl font-black text-cinnabar mt-0.5">${totalPractice} <span class="text-xs font-bold text-mutedText">回</span></div>
                </div>
              </div>

              <!-- 全系統題庫熟練進度條 -->
              <div id="home-mastery-box" class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
                <div class="flex items-center justify-between text-xs font-bold">
                  <span class="text-indigoInk"><i class="fa-solid fa-book text-indigoLight mr-1.5"></i>全系統題庫熟練進度</span>
                  <span id="home-sys-mastery-text" class="font-mono text-jade font-black">載入中...</span>
                </div>
                <div class="w-full h-3 rounded-full bg-paperDark overflow-hidden border border-[#CFD9E7]">
                  <div id="home-sys-mastery-bar" class="h-full bg-gradient-to-r from-jade to-emerald-500 rounded-full transition-all duration-500" style="width: 0%;"></div>
                </div>
                <div id="home-active-lib-pill" class="text-xs text-mutedText flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span>正在讀取題庫狀態...</span>
                </div>
              </div>

              <!-- 今日打卡狀態列 -->
              <div id="home-checkin-bar" class="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="font-bold text-emerald-900">
                  <i class="fa-solid fa-calendar-day text-jade mr-1.5"></i>正在確認今日簽到狀態...
                </span>
                <a href="#profile" class="px-3 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white font-black">前往打卡</a>
              </div>
            </section>
          </div>

          <!-- 右欄 (5/12)：錯題提醒 ＋ 學院公告 -->
          <div class="lg:col-span-5 space-y-5">
            <section class="academy-card p-5 space-y-3 border-t-4 border-t-cinnabar">
              <div class="flex items-center justify-between gap-2">
                <h2 class="font-serif font-black text-base text-indigoInk">
                  <i class="fa-solid fa-bookmark text-cinnabar mr-1.5"></i>待複習錯題本
                </h2>
                <button type="button" id="home-open-wrongbook" class="px-3 py-1.5 rounded-xl bg-paperDark hover:bg-slate-200 text-indigoInk text-xs font-black border border-[#CFD9E7] cursor-pointer">
                  <i class="fa-solid fa-print mr-1"></i>檢視 / 列印
                </button>
              </div>
              <div class="grid grid-cols-2 gap-2.5 text-xs">
                <div class="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                  <div class="text-mutedText font-bold">認讀錯題</div>
                  <div class="text-lg font-black text-cinnabar mt-0.5"><span id="home-wrong-rec">--</span> 題</div>
                </div>
                <div class="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                  <div class="text-mutedText font-bold">拼寫錯題</div>
                  <div class="text-lg font-black text-amber-800 mt-0.5"><span id="home-wrong-spell">--</span> 題</div>
                </div>
              </div>
              <p class="text-[11px] text-mutedText">答錯單字會自動收錄，點擊「檢視 / 列印」可聽發音或印出 A4 純單字考卷！</p>
            </section>

            <section class="academy-card p-5 space-y-3">
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
                <h2 class="font-serif font-black text-base text-indigoInk">
                  <i class="fa-solid fa-bullhorn text-gilded mr-1.5"></i>學院最新公告
                </h2>
                <span class="text-[11px] text-mutedText font-bold">即時同步</span>
              </div>
              <div id="home-anno-list" class="space-y-2.5 text-xs text-mutedText">
                <div class="py-4 text-center"><i class="fa-solid fa-spinner fa-spin mr-1"></i>載入公告中...</div>
              </div>
            </section>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#home-go-lobby").onclick = () => { window.location.hash = "lobby"; };
    container.querySelector("#home-go-profile").onclick = () => { window.location.hash = "profile"; };
    const upBtn = container.querySelector("#home-upgrade-btn");
    if (upBtn) upBtn.onclick = () => openUpgradeGate();

    let loadedWords = [];
    let loadedWrongBook = null;

    container.querySelector("#home-open-wrongbook").onclick = () => {
      if (!loadedWrongBook) return;
      openWrongBookModal({
        uid,
        db,
        wordList: loadedWords,
        wrongBook: loadedWrongBook,
        onChange: () => {
          const recEl = container.querySelector("#home-wrong-rec");
          const spEl = container.querySelector("#home-wrong-spell");
          if (recEl) recEl.textContent = String(getWrongPoolCount(loadedWords, loadedWrongBook, POOL_RECOGNITION));
          if (spEl) spEl.textContent = String(getWrongPoolCount(loadedWords, loadedWrongBook, POOL_SPELLING));
        }
      });
    };

    Promise.all([
      loadSharedWordBank(db, { trialOnly: limits.isTrial, limit: limits.wordLimit }).catch(() => []),
      loadWordMasteryState(uid, db).catch(() => null),
      loadWrongBook(uid, db).catch(() => null),
      fetchVersionedData(db, { cacheKey: "announcements_v1", versionKey: "announcements", dbPath: DB_PATHS.ANNOUNCEMENTS, ttlMs: 30 * 60 * 1000 }).catch(() => null),
      (!limits.isTrial && db) ? db.ref(`${DB_PATHS.LICENSES}/${uid}`).once("value").then((s) => s.val()).catch(() => null) : Promise.resolve(null),
      fetchVersionedData(db, { cacheKey: "cards_meta_v1", versionKey: "cards_meta", dbPath: DB_PATHS.CARDS_META }).catch(() => null)
    ]).then(([words, masteryState, wrongBook, rawAnnos, licData, cardsMeta]) => {
      loadedWords = words || [];
      loadedWrongBook = wrongBook;

      if (cardsMeta && typeof cardsMeta === "object") {
        const totalMeta = Object.keys(cardsMeta).length;
        const cardsStatEl = container.querySelector("#home-cards-stat");
        if (cardsStatEl && totalMeta > 0) {
          cardsStatEl.innerHTML = `${uniqueCards}<span class="text-xs font-bold text-mutedText"> / ${totalMeta}</span>`;
        }
      }

      if (masteryState) {
        const sysMap = getLibraryMasteryMap(masteryState.masteryByLibrary, SYSTEM_LIBRARY_ID);
        const sysSummary = getMasterySummary(loadedWords, sysMap, masteryState.config.systemThreshold);
        const pct = sysSummary.total > 0 ? Math.round((sysSummary.masteredBankCount / sysSummary.total) * 100) : 0;
        const txtEl = container.querySelector("#home-sys-mastery-text");
        const barEl = container.querySelector("#home-sys-mastery-bar");
        const activePill = container.querySelector("#home-active-lib-pill");
        if (txtEl) txtEl.textContent = `${sysSummary.masteredBankCount} / ${sysSummary.total} 字 (${pct}%)`;
        if (barEl) barEl.style.width = `${Math.min(100, pct)}%`;

        const activeMeta = getLibraryMeta(masteryState.config, masteryState.config.selectedQuizLibraryId);
        const customCount = (masteryState.config.batches || []).length;
        if (activePill) {
          activePill.innerHTML = `
            <span>上次測驗題庫：<strong class="text-indigoInk">${activeMeta.isSystem ? "📚" : "📝"} ${escapeHtml(activeMeta.name)}</strong></span>
            <span class="font-mono text-[11px] bg-paperDark px-2 py-0.5 rounded-lg border border-[#CFD9E7]">已建 ${customCount} 組自訂題庫</span>
          `;
        }
      }

      if (wrongBook) {
        const recEl = container.querySelector("#home-wrong-rec");
        const spEl = container.querySelector("#home-wrong-spell");
        if (recEl) recEl.textContent = String(getWrongPoolCount(loadedWords, wrongBook, POOL_RECOGNITION));
        if (spEl) spEl.textContent = String(getWrongPoolCount(loadedWords, wrongBook, POOL_SPELLING));
      }

      const checkinBar = container.querySelector("#home-checkin-bar");
      if (checkinBar) {
        const today = getTodayStr();
        const latest = licData?.latestLoginDate || licData?.lastCheckinDate || profile.lastCheckinDate || "";
        const streak = Number(licData?.streak ?? profile.streak ?? 0);
        const checkedToday = Boolean(licData?.checkinHistory?.[today]) || latest === today;
        checkinBar.innerHTML = checkedToday
          ? `<span class="font-bold text-emerald-900"><i class="fa-solid fa-circle-check text-jade mr-1.5"></i>今日已完成簽到！目前連續學習 <strong>${streak}</strong> 天</span><a href="#profile" class="text-jade font-black hover:underline">查看簽到日曆 →</a>`
          : `<span class="font-bold text-amber-950"><i class="fa-solid fa-sparkles text-amber-600 mr-1.5"></i>今天還沒簽到領點數喔！（目前連續 ${streak} 天）</span><a href="#profile" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black">立即前往簽到</a>`;
      }

      const annoBox = container.querySelector("#home-anno-list");
      if (annoBox) {
        let list = [];
        if (Array.isArray(rawAnnos)) list = rawAnnos.filter(Boolean);
        else if (rawAnnos && typeof rawAnnos === "object") list = Object.values(rawAnnos).filter(Boolean);
        list = list.filter((a) => a.active !== false && a.status !== "隱藏").slice(0, 4);

        if (list.length === 0) {
          annoBox.innerHTML = `<div class="py-6 text-center text-mutedText bg-paperDark/40 rounded-xl">目前尚無新公告，祝你學習愉快！</div>`;
        } else {
          annoBox.innerHTML = list.map((a) => {
            const title = String(a.title || a.標題 || "系統公告").trim();
            const content = String(a.content || a.內容 || "").trim();
            const dateStr = formatDateLabel(a.date || a.日期 || a.createdAt);
            const imgUrl = normalizeImageUrl(a.imageUrl || a.image || a.圖片 || "");
            return `
              <div class="p-3.5 rounded-xl bg-paperDark/55 border border-[#D8E0EB] space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-black text-indigoInk text-xs sm:text-sm">${escapeHtml(title)}</span>
                  ${dateStr ? `<span class="text-[10px] font-mono text-mutedText shrink-0">${escapeHtml(dateStr)}</span>` : ""}
                </div>
                ${content ? `<p class="text-xs text-mutedText leading-relaxed whitespace-pre-line">${escapeHtml(content)}</p>` : ""}
                ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(title)}" class="w-full max-h-40 object-cover rounded-xl border border-[#CFD9E7] mt-1 cursor-pointer home-anno-img" onerror="this.style.display='none'" />` : ""}
              </div>
            `;
          }).join("");

          annoBox.querySelectorAll(".home-anno-img").forEach((img) => {
            img.onclick = () => {
              const overlay = document.createElement("div");
              overlay.className = "fixed inset-0 z-[100] bg-slate-950/85 flex items-center justify-center p-4 cursor-pointer";
              overlay.innerHTML = `<img src="${escapeHtml(img.src)}" class="max-w-full max-h-[88vh] rounded-2xl shadow-2xl border-2 border-white/20" />`;
              overlay.onclick = () => overlay.remove();
              document.body.appendChild(overlay);
            };
          });
        }
      }
    });
  }
};

// modules/groups/script.js
// GEPT Oxford Club — 共學小組獨立模組（比照成語網站共學小組五大功能分頁，零自由打字聊天最安心）
// 1. 總覽與播報（建組／邀請碼加入、公告、本週共同目標集氣領獎、即時動態＋預設表情反應）
// 2. 排行榜與加油（本週／本月榜、預設加油貼圖互送賺點數）
// 3. 同卷・任務與題庫（每日同卷挑戰、老師小考試題庫、共享單字包一鍵匯入個人自訂題庫、CSV／A4報表匯出）
// 4. 小組錯題榜（全組高頻錯題＋發音與詳解＋特訓＋A4 列印）
// 5. 卡牌互助中心（重複卡保護 >= 2 張、缺卡許願池、直接送卡與換卡上架）

import {
  DB_PATHS,
  LINE_SUPPORT_ID,
  LINE_SUPPORT_URL,
  escapeHtml,
  getFirebaseDb,
  speakEnglish,
  stopEnglishSpeech,
  getSpeechRate,
  renderSpeakBtnHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import { fetchVersionedData } from "../../assets/js/localCache.js?v=20261212a";
import { printWordListA4 } from "../../assets/js/printSheet.js?v=20261212a";
import {
  loadSharedWordBank,
  loadWordMasteryState,
  createBatchGroup,
  addWordsBulkToActiveBatch,
  saveMasteryConfig,
  parseBulkWordText,
  getWordText,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";
import { openUpgradeGate } from "../../assets/js/accessGate.js?v=20261212a";
import { buildSecretCardIdSet } from "../../assets/js/cardRules.js?v=20261219a";
import {
  CHEER_PRESETS,
  FEED_REACTION_PRESETS,
  getTaipeiTodayKey,
  getTaipeiWeekKey,
  getTaipeiMonthKey,
  pickDailyChallengeWords,
  canUserCreateGroup,
  canUserManageGroups,
  resolveGroupLicenseAccess,
  getCachedGroupLicenseAccess,
  getMemberRoleLabel,
  loadUserGroupIds,
  subscribeGroup,
  createGroup,
  joinGroupByInviteCode,
  leaveGroup,
  saveLeaderAnnouncement,
  toggleFeedReaction,
  updateWeeklyGoal,
  claimWeeklyGoalReward,
  sendPeerCheer,
  publishGroupQuiz,
  deleteGroupQuiz,
  publishGroupLibraryPack,
  deleteGroupLibraryPack,
  recordGroupQuizStats,
  updateMemberWishlist,
  getSavedActiveGroupId,
  setSavedActiveGroupId
} from "../../assets/js/groupStore.js?v=20261219a";
import {
  MAX_DAILY_GIFTS,
  ANY_CARD_ID,
  normalizeCardImg,
  countUserGiftsSentToday,
  claimPendingIncomingCards,
  sendDirectCardGift,
  createTradeOffer,
  cancelTradeOffer,
  acceptTradeOffer
} from "../../assets/js/groupTrade.js?v=20261219a";
import { exportGroupCsv, printGroupReportA4 } from "../../assets/js/groupReport.js?v=20261219a";
import { mountCoopBoggleView } from "./coopBoggleView.js?v=20261219a";
import { mountCoopWordSearchView } from "./coopWordSearchView.js?v=20261219a";
import { mountCoopCrosswordView } from "./coopCrosswordView.js?v=20261219a";

const DEFAULT_AVATAR = "./assets/img/oxford/mascot-corgi.jpg";

const SUB_TABS = [
  { key: "overview", label: "總覽與播報", icon: "fa-bullhorn" },
  { key: "ranking", label: "排行榜與加油", icon: "fa-trophy" },
  { key: "quizzes", label: "同卷・任務與題庫", icon: "fa-clipboard-check" },
  { key: "coop_games", label: "合作單字遊戲", icon: "fa-gamepad" },
  { key: "wrong", label: "小組錯題榜", icon: "fa-book-medical" },
  { key: "trade", label: "卡牌互助中心", icon: "fa-gift" }
];

const COOP_GAME_TABS = [
  { key: "boggle", label: "🧩 合作 Boggle", sub: "3×3 / 4×4 字母盤挖字", roomKey: "boggleRoom" },
  { key: "wordsearch", label: "🔍 合作 Word Search", sub: "全組彩色螢光字海尋寶", roomKey: "wordSearchRoom" },
  { key: "crossword", label: "✏️ 合作 Crossword", sub: "免輪流平行填字・交叉助攻", roomKey: "crosswordRoom" }
];

const FALLBACK_CARDS = {
  A01: { id: "A01", category: "英倫典藏", name: "牛津柯基學士", rarity: "SSR", imageUrl: "" },
  A02: { id: "A02", category: "英倫典藏", name: "大笨鐘守望者", rarity: "SR", imageUrl: "" },
  A03: { id: "A03", category: "英倫典藏", name: "紅磚圖書館員", rarity: "R", imageUrl: "" },
  A04: { id: "A04", category: "英倫典藏", name: "雙層巴士領航員", rarity: "N", imageUrl: "" }
};

function rarityBadgeCls(r) {
  const up = String(r || "N").toUpperCase();
  if (up === "SSR") return "bg-amber-400 text-indigoInk";
  if (up === "SR") return "bg-purple-200 text-purple-900";
  if (up === "R") return "bg-sky-200 text-sky-900";
  return "bg-slate-200 text-slate-800";
}

function formatRelativeTime(ts) {
  const diff = Math.max(0, Date.now() - Number(ts || 0));
  const min = Math.floor(diff / 60000);
  if (min < 1) return "剛剛";
  if (min < 60) return `${min} 分鐘前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小時前`;
  return `${Math.floor(hr / 24)} 天前`;
}

function renderFeedDescription(ev) {
  const name = `<strong>${escapeHtml(ev.actorName || ev.actorUid || "組員")}</strong>`;
  const p = ev.payload || {};
  switch (ev.type) {
    case "group_created":
      return `🎉 ${name} 建立了 GEPT 共學小組「<strong>${escapeHtml(p.groupName || "")}</strong>」！`;
    case "member_joined":
      return `👋 ${name} 加入了本小組，一起來背單字衝 GEPT 吧！`;
    case "quiz_published":
      return `📘 老師／管理人 ${name} 發布了小組小考「<strong>${escapeHtml(p.title || "")}</strong>」（共 ${Number(p.count || 0)} 題）！`;
    case "pack_shared":
      return `📦 老師／管理人 ${name} 分享了單字包「<strong>${escapeHtml(p.title || "")}</strong>」（共 ${Number(p.count || 0)} 字），快一鍵匯入自訂題庫！`;
    case "quiz_done":
      return `🏆 ${name} 完成小組小考「<strong>${escapeHtml(p.title || "")}</strong>」，獲得 <strong class="text-cinnabar">${Number(p.score || 0)} 分</strong>！`;
    case "daily_done":
      return `⚡ ${name} 完成今日全組同卷挑戰：答對 <strong>${Number(p.correct || 0)}/${Number(p.total || 10)}</strong> 題！`;
    case "trade_done":
      return `🤝 ${name} 與 <strong>${escapeHtml(p.partnerName || "隊友")}</strong> 完成卡牌交換（${escapeHtml(p.deliveredCardName || "")} ⇄ ${escapeHtml(p.offerCardName || "")}）！`;
    case "card_gift":
      return `🎁 ${name} 送給 <strong>${escapeHtml(p.targetName || "隊友")}</strong> 1 張「<strong>${escapeHtml(p.cardName || "")}</strong>」！`;
    case "peer_cheer":
      return `${escapeHtml(p.icon || "📣")} ${name} 送給 <strong>${escapeHtml(p.targetName || "隊友")}</strong> 一句加油：「${escapeHtml(p.text || "")}」`;
    case "goal_reached":
      return `🎊 太棒了！在 ${name} 的助攻下，全組達成本週共同目標（${Number(p.target || 0)} 題），全員可領 +50 pts！`;
    case "secret_card":
      return `🎆 太神啦！${name} 抽到了「<strong>${escapeHtml(p.category || "")}</strong>」系列的隱藏版「<strong class="text-amber-700">👑 ${escapeHtml(p.cardName || "")}</strong>」！`;
    default:
      return `📌 ${name} 完成了新的學習紀錄！`;
  }
}

export default {
  id: "groups",
  _unsubGroup: null,
  _unmountCoopBoggle: null,

  destroy: function () {
    stopEnglishSpeech();
    if (typeof this._unmountCoopBoggle === "function") {
      try { this._unmountCoopBoggle(); } catch {}
      this._unmountCoopBoggle = null;
    }
    if (typeof this._unsubGroup === "function") {
      this._unsubGroup();
      this._unsubGroup = null;
    }
  },

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;

    let fullBank = [];
    let wordMap = new Map();
    let cardsMeta = { ...FALLBACK_CARDS };
    let myGroupIds = [];
    let activeGroupId = "";
    let activeGroup = null;
    let activeTab = "overview";
    let activeCoopGame = "boggle"; // "boggle" | "wordsearch" | "crossword"
    let rankPeriod = "weekly";
    let rankSort = "answered";
    let showCreateForm = false;
    let showPublishQuizForm = false;
    let showSharePackForm = false;
    let cheerTarget = null;
    let activeQuizSession = null;
    let mountedCoopKey = "";

    const unmountCoopBoggle = () => {
      if (typeof this._unmountCoopBoggle === "function") {
        try { this._unmountCoopBoggle(); } catch {}
        this._unmountCoopBoggle = null;
      }
      mountedCoopKey = "";
    };

    const getUid = () => String(store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST").trim().toUpperCase();
    const getProfile = () => store?.getState?.()?.profile || {};
    const canManage = () => Boolean(canUserManageGroups());
    const canCreate = () => Boolean(canUserCreateGroup());

    const clearSub = () => {
      if (typeof this._unsubGroup === "function") {
        this._unsubGroup();
        this._unsubGroup = null;
      }
    };

    try {
      fullBank = await loadSharedWordBank(db);
      fullBank.forEach((w) => { if (w?._idKey) wordMap.set(w._idKey, w); });
    } catch {}

    try {
      const rawCards = db ? await fetchVersionedData(db, {
        cacheKey: "cards_meta_v1",
        versionKey: "cards",
        fetcher: async () => {
          const snap = await db.ref(DB_PATHS.CARDS_META).once("value");
          return snap.exists() ? snap.val() : null;
        }
      }) : null;
      if (rawCards && typeof rawCards === "object" && Object.keys(rawCards).length > 0) {
        const secretIdSet = buildSecretCardIdSet(rawCards);
        const norm = {};
        Object.entries(rawCards).forEach(([k, v]) => {
          if (!v || typeof v !== "object") return;
          const cid = String(v.id || k).trim();
          norm[cid] = {
            id: cid,
            category: String(v.category || "精選").trim(),
            name: String(v.name || v.cardname || cid).trim(),
            rarity: String(v.rarity || "N").toUpperCase(),
            sortOrder: Number(v.sortOrder || 0),
            isSecret: secretIdSet.has(cid),
            imageUrl: normalizeCardImg(v.imageUrl || "")
          };
        });
        if (Object.keys(norm).length > 0) cardsMeta = norm;
      }
    } catch {}

    const refreshUserGroups = async () => {
      await resolveGroupLicenseAccess(db);
      myGroupIds = await loadUserGroupIds(getUid(), db);
      const saved = getSavedActiveGroupId();
      if (saved && myGroupIds.includes(saved)) activeGroupId = saved;
      else activeGroupId = myGroupIds[0] || "";
      setSavedActiveGroupId(activeGroupId);

      clearSub();
      if (activeGroupId) {
        this._unsubGroup = subscribeGroup(activeGroupId, (snap) => {
          activeGroup = snap;
          if (snap) {
            claimPendingIncomingCards(activeGroupId, snap, db)
              .then((cnt) => {
                if (cnt > 0) window.showToast?.(`🎁 收到隊友寄來的 ${cnt} 張卡牌，已自動入庫！`, "success");
              })
              .catch(() => {});
          }
          render();
        }, db);
      } else {
        activeGroup = null;
        render();
      }
    };

    const startGroupQuiz = ({ type, quizId = "", title, words }) => {
      if (!Array.isArray(words) || words.length === 0) {
        window.showToast?.("沒有可出題的單字！", "warn");
        return;
      }
      const buildOptions = (targetItem) => {
        const correctZh = getWordZh(targetItem);
        const distractors = fullBank
          .filter((w) => w._idKey !== targetItem._idKey && getWordZh(w) && getWordZh(w) !== correctZh)
          .sort(() => Math.random() - 0.5)
          .slice(0, 3)
          .map((w) => getWordZh(w));
        return [correctZh, ...distractors].sort(() => Math.random() - 0.5);
      };

      activeQuizSession = {
        type,
        quizId,
        title,
        items: words,
        index: 0,
        correct: 0,
        wrongIds: [],
        selectedOpt: null,
        answered: false,
        finished: false,
        options: buildOptions(words[0]),
        buildOptions
      };
      render();
    };

    const renderQuizRunnerHtml = () => {
      const s = activeQuizSession;
      if (s.finished) {
        const pct = s.items.length > 0 ? Math.round((s.correct / s.items.length) * 100) : 0;
        return `
          <div class="academy-card p-6 space-y-4 border-2 border-emerald-300 bg-emerald-50/40">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="font-serif text-xl font-black text-indigoInk">🎉 完成「${escapeHtml(s.title)}」！</h2>
              <span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-xs font-black">得分 ${pct} 分（答對 ${s.correct}/${s.items.length}）</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
              ${s.items.map((w) => {
                const isWrong = s.wrongIds.includes(w._idKey);
                return `
                  <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white border ${isWrong ? "border-rose-300" : "border-emerald-200"}">
                    <div class="min-w-0 flex-1">
                      <div class="font-black text-sm text-indigoInk">${escapeHtml(getWordText(w))}</div>
                      <div class="text-[11px] text-mutedText truncate">${escapeHtml(getWordZh(w))}</div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      ${renderSpeakBtnHtml(getWordText(w), { size: "xs" })}
                      ${renderWordDetailBtnHtml(w._idKey, { word: getWordText(w), label: "詳解", size: "xs" })}
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
            <div class="flex justify-end">
              <button type="button" id="gq-exit-btn" class="px-6 py-2.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm cursor-pointer btn-storybook">
                返回共學小組
              </button>
            </div>
          </div>
        `;
      }

      const cur = s.items[s.index];
      const word = getWordText(cur);
      const pos = getWordPos(cur);
      const zh = getWordZh(cur);
      const labels = ["A", "B", "C", "D"];

      return `
        <div class="academy-card p-5 sm:p-6 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
            <div class="flex items-center gap-2">
              <span class="px-3 py-1 rounded-full bg-indigoInk text-white text-xs font-black">${escapeHtml(s.title)}</span>
              <span class="text-xs font-black text-mutedText">第 ${s.index + 1} / ${s.items.length} 題（不計時）</span>
            </div>
            <button type="button" id="gq-abort-btn" class="px-3 py-1.5 rounded-xl bg-paperDark hover:bg-slate-200 text-xs font-bold text-indigoInk cursor-pointer">
              離開測驗
            </button>
          </div>

          <div class="p-5 rounded-2xl bg-paper border border-[#D8E0EB] text-center space-y-2">
            <div class="flex items-center justify-center gap-2 flex-wrap">
              <span class="text-2xl sm:text-3xl font-black text-indigoInk">${escapeHtml(word)}</span>
              ${pos ? `<span class="px-2 py-0.5 rounded bg-white border border-[#CFD9E7] text-xs font-mono font-bold text-mutedText">${escapeHtml(pos)}</span>` : ""}
            </div>
            <div class="flex items-center justify-center gap-2">
              ${renderSpeakBtnHtml(word, { label: "朗讀", size: "sm" })}
              ${renderSpeakBtnHtml(word, { label: "慢速", size: "sm", slow: true })}
            </div>
          </div>

          <!-- 2×2 四格左右選項 ＋ [A/B/C/D] 正右邊確定鈕 -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${s.options.map((opt, idx) => {
              const isSel = !s.answered && s.selectedOpt === opt;
              let cls = isSel
                ? "border-indigoInk bg-indigo-50/75 ring-2 ring-indigoInk/15"
                : "border-[#D8E0EB] hover:border-indigoInk bg-white";
              if (s.answered) {
                if (opt === zh) cls = "border-jade bg-emerald-50";
                else if (opt === s.selectedOpt) cls = "border-cinnabar bg-rose-50";
                else cls = "border-[#D8E0EB] opacity-65 bg-white";
              }
              return `
                <div role="button" tabindex="0" data-gq-opt="${escapeHtml(opt)}" class="gq-opt-btn p-4 rounded-2xl border-2 flex items-center gap-2.5 cursor-pointer transition ${cls}">
                  <span class="w-8 h-8 rounded-lg font-black text-sm flex items-center justify-center shrink-0 ${isSel ? "bg-indigoInk text-white" : "bg-paperDark text-indigoInk"}">${labels[idx]}</span>
                  ${isSel ? `<button type="button" id="gq-confirm-btn" class="px-3 py-1 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-xs shrink-0 cursor-pointer"><i class="fa-solid fa-check mr-1"></i>確定</button>` : ""}
                  <span class="text-sm font-bold text-inkText flex-1 break-words">${escapeHtml(opt)}</span>
                </div>
              `;
            }).join("")}
          </div>

          ${s.answered ? `
            <div class="p-4 rounded-2xl border ${s.selectedOpt === zh ? "bg-emerald-50 border-emerald-300 text-emerald-900" : "bg-rose-50 border-rose-300 text-rose-950"} flex flex-wrap items-center justify-between gap-2">
              <div class="text-sm font-black">
                ${s.selectedOpt === zh ? "✅ 答對了！" : `❌ 正確答案：${escapeHtml(zh)}`}
              </div>
              <div class="flex items-center gap-2">
                ${renderWordDetailBtnHtml(cur._idKey, { word, label: "詳解", size: "xs" })}
                <button type="button" id="gq-next-btn" class="px-5 py-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-xs sm:text-sm cursor-pointer">
                  ${s.index + 1 >= s.items.length ? "完成並送出成績 🏆" : "下一題 →"}
                </button>
              </div>
            </div>
          ` : ""}
        </div>
      `;
    };

    const render = () => {
      const uid = getUid();
      const profile = getProfile();
      const todayKey = getTaipeiTodayKey();
      const weekKey = getTaipeiWeekKey();
      const monthKey = getTaipeiMonthKey();
      const licAccess = getCachedGroupLicenseAccess();

      // 若正在合作單字遊戲分頁且同群組、同遊戲、同身分已掛載，避免外部事件把進行中棋盤整塊重刷
      const nextCoopKey = `${activeGroupId}::${activeCoopGame}::${canManage() ? "M" : "S"}::${uid}`;
      if (!activeQuizSession && activeGroup && activeTab === "coop_games" && mountedCoopKey === nextCoopKey && container.querySelector("#grp-coop-game-slot")) {
        return;
      }
      unmountCoopBoggle();

      if (activeQuizSession) {
        container.innerHTML = `<div class="space-y-5 animate-fade-in">${renderQuizRunnerHtml()}</div>`;
        bindQuizRunnerEvents();
        return;
      }

      const grp = activeGroup;
      const meta = grp?.meta || {};
      const members = Object.values(grp?.members || {});
      const wkNode = grp?.stats?.weekly?.[weekKey] || { totalCorrect: 0, goalTarget: 150, goalRewardPts: 50, goalClaimed: {}, byMember: {}, wrongCounts: {} };
      const moNode = grp?.stats?.monthly?.[monthKey] || { byMember: {}, wrongCounts: {} };

      const groupsHeroBannerHtml = `
        <section class="hero-banner-wrap relative overflow-hidden">
          <img src="./assets/img/oxford/hero-home.jpg" alt="GEPT 共學小組牛津柯基插畫" class="hero-banner-art" />
          <div class="hero-banner-scrim"></div>
          <div class="relative z-10 h-full flex flex-col justify-center p-6 sm:px-9 sm:py-7 max-w-2xl">
            <div class="flex items-center gap-2 mb-2.5">
              <span class="seal-stamp text-xs px-2.5 py-0.5">班級・好友・親子共學</span>
              <span class="text-xs font-bold text-mutedText">零自由聊天最安心・互送加油賺點數</span>
            </div>
            <h1 class="font-serif text-2xl sm:text-3xl font-black text-indigoInk leading-snug tracking-wide">
              GEPT 單字共學小組
            </h1>
            <p class="ui-desc text-mutedText mt-2 max-w-lg leading-relaxed">
              揪團挑戰每日同卷、線上合作單字遊戲（Boggle／字海尋寶／縱橫填字）、衝刺本週共同集氣目標，還能共享單字包與交換重複卡牌！
            </p>
          </div>
        </section>
      `;

      // 未登入正式授權或尚未開通「小組開通」時，顯示簡潔清楚的專屬引導頁
      if (!licAccess.groupEnabled) {
        container.innerHTML = `
          <div class="space-y-5 animate-fade-in">
            ${groupsHeroBannerHtml}
            <div class="academy-card p-6 sm:p-8 text-center space-y-4 border-2 border-amber-200 bg-gradient-to-br from-white to-amber-50/40">
              <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center text-2xl">
                <i class="fa-solid fa-lock"></i>
              </div>
              <div class="space-y-1.5">
                <h2 class="font-serif text-xl sm:text-2xl font-black text-indigoInk">
                  ${licAccess.isTrial ? "「共學小組」為正式授權開通專屬功能" : "本序號尚未開通「共學小組」功能"}
                </h2>
                <p class="text-xs sm:text-sm text-mutedText max-w-lg mx-auto leading-relaxed">
                  ${licAccess.isTrial
                    ? "目前為免費試用模式（50TEST）。請先登入已開通共學小組權限的正式授權序號，即可與班級、老師或家人組隊挑戰合作單字遊戲、每日同卷與卡牌互助！"
                    : `目前登入序號（<strong class="font-mono text-indigoInk">${escapeHtml(uid)}</strong>）尚未啟用共學小組權限。如需開通與夥伴組隊共學，請聯繫官方 LINE 客服！`}
                </p>
              </div>
              <div class="flex flex-wrap justify-center gap-3 pt-1">
                ${licAccess.isTrial ? `
                  <button type="button" id="grp-open-login-btn" class="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-xs sm:text-sm shadow cursor-pointer btn-storybook">
                    <i class="fa-solid fa-key"></i>
                    <span>輸入正式授權序號登入</span>
                  </button>
                ` : ""}
                <a href="${escapeHtml(LINE_SUPPORT_URL)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm shadow btn-storybook">
                  <i class="fa-brands fa-line text-base"></i>
                  <span>聯繫官方 LINE 客服 ${escapeHtml(LINE_SUPPORT_ID)}</span>
                </a>
              </div>
            </div>
          </div>
        `;
        const loginBtn = container.querySelector("#grp-open-login-btn");
        if (loginBtn) loginBtn.onclick = () => openUpgradeGate();
        return;
      }

      const myRoleBadgeHtml = licAccess.groupRole === "admin"
        ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-black">👑 管理者</span>`
        : licAccess.groupRole === "teacher"
          ? `<span class="px-2.5 py-0.5 rounded-full bg-indigo-100 border border-indigo-200 text-indigoInk text-[11px] font-black">📘 老師</span>`
          : `<span class="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-[11px] font-black">🎓 學生</span>`;

      // 無小組時的歡迎頁（管理者可建組或加入；老師／學生只顯示加入小組）
      if (!grp) {
        const presetCode = escapeHtml(licAccess.defaultInviteCode || "");
        container.innerHTML = `
          <div class="space-y-5 animate-fade-in">
            ${groupsHeroBannerHtml}

            <div class="${canCreate() ? "grid grid-cols-1 md:grid-cols-2 gap-5" : "max-w-xl mx-auto"}">
              <!-- 輸入邀請碼加入 -->
              <div class="academy-card p-6 space-y-4 border-t-4 border-t-jade">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <span class="w-10 h-10 rounded-xl bg-emerald-50 text-jade border border-emerald-200 flex items-center justify-center text-lg"><i class="fa-solid fa-ticket"></i></span>
                    <div>
                      <h2 class="font-serif font-black text-lg text-indigoInk">輸入 6 碼邀請碼加入小組</h2>
                      <p class="text-xs text-mutedText">${presetCode ? `已自動帶入指定邀請碼「${presetCode}」，直接點擊加入即可！` : "向管理者或老師取得 6 碼邀請碼即可加入"}</p>
                    </div>
                  </div>
                  ${myRoleBadgeHtml}
                </div>
                <form id="grp-join-form" class="flex gap-2">
                  <input type="text" id="grp-join-code" maxlength="8" value="${presetCode}" placeholder="例如：GQNU6B" class="flex-1 px-4 py-2.5 rounded-xl bg-paper border border-[#CFD9E7] font-mono font-black uppercase tracking-widest text-indigoInk focus:outline-none focus:border-indigoInk" />
                  <button type="submit" class="px-5 py-2.5 rounded-xl bg-jade hover:bg-emerald-700 text-white font-black text-sm cursor-pointer btn-storybook shrink-0">加入小組</button>
                </form>
              </div>

              ${canCreate() ? `
                <!-- 建立新小組（僅管理者顯示） -->
                <div class="academy-card p-6 space-y-4 border-t-4 border-t-indigoInk">
                  <div class="flex items-center gap-2.5">
                    <span class="w-10 h-10 rounded-xl bg-indigo-50 text-indigoInk border border-indigo-200 flex items-center justify-center text-lg"><i class="fa-solid fa-people-group"></i></span>
                    <div>
                      <h2 class="font-serif font-black text-lg text-indigoInk">建立新的 GEPT 共學小組</h2>
                      <p class="text-xs text-mutedText">${presetCode ? `建立後將優先套用您的指定小隊邀請碼「${presetCode}」` : "建立後系統會自動產生 6 碼邀請碼供組員加入"}</p>
                    </div>
                  </div>
                  <form id="grp-create-form" class="space-y-2.5">
                    <input type="text" id="grp-create-name" maxlength="24" placeholder="小組名稱（例如：五年三班 GEPT 衝刺團）" class="w-full px-4 py-2.5 rounded-xl bg-paper border border-[#CFD9E7] text-sm font-bold text-indigoInk focus:outline-none focus:border-indigoInk" />
                    <input type="text" id="grp-create-desc" maxlength="60" placeholder="一句共學口號（選填，例如：每天 10 題一起過初級！）" class="w-full px-4 py-2 rounded-xl bg-paper border border-[#CFD9E7] text-xs font-bold text-mutedText focus:outline-none focus:border-indigoInk" />
                    <button type="submit" class="w-full py-2.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm cursor-pointer btn-storybook">
                      <i class="fa-solid fa-plus mr-1"></i>立即建立共學小組
                    </button>
                  </form>
                </div>
              ` : ""}
            </div>
          </div>
        `;
        bindEmptyStateEvents();
        return;
      }

      // ===== 已有小組：主控制台 =====
      const goalTarget = Math.max(1, Number(wkNode.goalTarget || 150));
      const goalCur = Number(wkNode.totalCorrect || 0);
      const goalPct = Math.min(100, Math.round((goalCur / goalTarget) * 100));
      const goalReached = goalCur >= goalTarget;
      const goalClaimed = Boolean(wkNode.goalClaimed?.[uid]);

      let tabBodyHtml = "";

      if (activeTab === "overview") {
        const feeds = Object.values(grp.feed || {}).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        tabBodyHtml = `
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <!-- 左側：公告 ＋ 共同目標集氣 -->
            <div class="lg:col-span-5 space-y-4">
              <!-- 老師公告欄 -->
              <div class="academy-card p-5 space-y-3 border-l-4 border-l-cinnabar">
                <div class="flex items-center justify-between gap-2">
                  <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-thumbtack text-cinnabar mr-1.5"></i>小組置頂公告</h3>
                </div>
                ${grp.announcement?.text ? `
                  <div class="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 text-sm font-bold text-inkText leading-relaxed">
                    ${escapeHtml(grp.announcement.text)}
                    <div class="text-[11px] text-mutedText mt-1.5">— ${escapeHtml(grp.announcement.authorName || "老師")} · ${formatRelativeTime(grp.announcement.updatedAt)}</div>
                  </div>
                ` : `<p class="text-xs text-mutedText">目前尚無置頂公告。</p>`}
                ${canManage() ? `
                  <form id="grp-ann-form" class="flex gap-2">
                    <input type="text" id="grp-ann-input" value="${escapeHtml(grp.announcement?.text || "")}" maxlength="120" placeholder="輸入公告內容（留空送出可清除）..." class="flex-1 px-3 py-2 rounded-xl bg-paper border border-[#CFD9E7] text-xs font-bold text-inkText" />
                    <button type="submit" class="px-3.5 py-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer shrink-0">更新</button>
                  </form>
                ` : ""}
              </div>

              <!-- 本週共同目標集氣 -->
              <div class="academy-card p-5 space-y-3 border-l-4 border-l-gilded">
                <div class="flex items-center justify-between gap-2">
                  <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-fire text-gilded mr-1.5"></i>本週全組共同目標</h3>
                  <span class="text-xs font-mono font-black text-cinnabar">${goalCur} / ${goalTarget} 題</span>
                </div>
                <div class="w-full h-3 rounded-full bg-paperDark overflow-hidden border border-[#CFD9E7]">
                  <div class="h-full bg-gradient-to-r from-gilded to-cinnabar transition-all" style="width:${goalPct}%"></div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span class="text-mutedText font-bold">全組累計答對達標，每位組員可領 <strong class="text-cinnabar">+50 pts</strong>！</span>
                  ${goalReached
                    ? (goalClaimed
                      ? `<span class="px-3 py-1 rounded-lg bg-emerald-100 text-jade font-black">✅ 本週已領獎</span>`
                      : `<button type="button" id="grp-claim-goal-btn" class="px-3.5 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black cursor-pointer btn-storybook">領取 +50 pts 🎁</button>`)
                    : `<span class="font-black text-indigoInk">進度 ${goalPct}%</span>`}
                </div>
                ${canManage() ? `
                  <form id="grp-goal-form" class="flex items-center gap-2 pt-2 border-t border-[#E9EFF6] text-xs">
                    <span class="font-bold text-mutedText">設定週目標：</span>
                    <input type="number" id="grp-goal-input" min="30" max="2000" value="${goalTarget}" class="w-20 px-2 py-1 rounded-lg bg-paper border border-[#CFD9E7] font-mono font-black text-indigoInk" />
                    <button type="submit" class="px-3 py-1 rounded-lg bg-paperDark hover:bg-slate-200 text-indigoInk font-black cursor-pointer">套用</button>
                  </form>
                ` : ""}
              </div>
            </div>

            <!-- 右側：即時播報牆（零自由聊天，僅預設表情互動） -->
            <div class="lg:col-span-7 academy-card p-5 space-y-3">
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
                <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-bullhorn text-indigoLight mr-1.5"></i>即時動態播報牆</h3>
                <span class="text-[11px] font-bold text-mutedText">僅限系統事件與表情按讚・安全零聊天</span>
              </div>
              <div class="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                ${feeds.length === 0 ? `<div class="py-10 text-center text-xs text-mutedText">目前尚無動態，快去完成今日同卷吧！</div>` : feeds.map((ev) => `
                  <div class="p-3 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2">
                    <div class="flex items-start justify-between gap-2 text-xs sm:text-sm text-inkText leading-relaxed">
                      <div>${renderFeedDescription(ev)}</div>
                      <span class="text-[10px] text-mutedText shrink-0">${formatRelativeTime(ev.createdAt)}</span>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                      ${FEED_REACTION_PRESETS.map((r) => {
                        const cnt = Object.keys(ev.reactions?.[r.key] || {}).length;
                        const mine = Boolean(ev.reactions?.[r.key]?.[uid]);
                        return `
                          <button type="button" data-react-ev="${escapeHtml(ev.id)}" data-react-key="${r.key}" class="grp-react-btn px-2 py-0.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                            mine ? "bg-indigoInk text-white border-indigoInk" : "bg-white hover:bg-paperDark text-inkText border-[#CFD9E7]"
                          }">${r.icon}${cnt > 0 ? ` ${cnt}` : ""}</button>
                        `;
                      }).join("")}
                    </div>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>
        `;
      } else if (activeTab === "ranking") {
        const statsBucket = rankPeriod === "monthly" ? (moNode.byMember || {}) : (wkNode.byMember || {});
        const ranked = [...members].sort((a, b) => {
          const sa = statsBucket[a.uid] || {};
          const sb = statsBucket[b.uid] || {};
          if (rankSort === "points") return Number(sb.points || 0) - Number(sa.points || 0);
          if (rankSort === "accuracy") {
            const aa = sa.answered ? sa.correct / sa.answered : 0;
            const ab = sb.answered ? sb.correct / sb.answered : 0;
            return ab - aa;
          }
          return Number(sb.answered || 0) - Number(sa.answered || 0);
        });

        tabBodyHtml = `
          <div class="academy-card p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
              <div class="flex items-center gap-1.5">
                <button type="button" data-rank-period="weekly" class="px-3.5 py-1.5 rounded-xl text-xs font-black cursor-pointer ${rankPeriod === "weekly" ? "bg-indigoInk text-white" : "bg-paperDark text-indigoInk"}">本週榜 (${weekKey})</button>
                <button type="button" data-rank-period="monthly" class="px-3.5 py-1.5 rounded-xl text-xs font-black cursor-pointer ${rankPeriod === "monthly" ? "bg-indigoInk text-white" : "bg-paperDark text-indigoInk"}">本月榜 (${monthKey})</button>
              </div>
              <div class="flex items-center gap-1.5 text-xs">
                <span class="font-bold text-mutedText">排序：</span>
                ${[
                  { k: "answered", l: "答題數" },
                  { k: "points", l: "積點" },
                  { k: "accuracy", l: "正確率" }
                ].map((s) => `
                  <button type="button" data-rank-sort="${s.k}" class="px-2.5 py-1 rounded-lg font-black border cursor-pointer ${rankSort === s.k ? "bg-cinnabar text-white border-cinnabar" : "bg-white text-indigoInk border-[#CFD9E7]"}">${s.l}</button>
                `).join("")}
              </div>
            </div>

            ${cheerTarget ? `
              <div class="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-2.5 animate-fade-in">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs sm:text-sm font-black text-amber-950">📣 選擇一句加油貼圖送給「${escapeHtml(cheerTarget.name)}」（送出 +2 pts）：</span>
                  <button type="button" id="grp-cheer-cancel" class="text-xs font-bold text-mutedText hover:text-cinnabar cursor-pointer">取消</button>
                </div>
                <div class="flex flex-wrap gap-2">
                  ${CHEER_PRESETS.map((c) => `
                    <button type="button" data-send-cheer="${c.key}" class="px-3.5 py-2 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-xs font-black text-indigoInk cursor-pointer">
                      ${c.icon} ${escapeHtml(c.label)}
                    </button>
                  `).join("")}
                </div>
              </div>
            ` : ""}

            <div class="space-y-2">
              ${ranked.map((m, idx) => {
                const st = statsBucket[m.uid] || {};
                const ans = Number(st.answered || 0);
                const cor = Number(st.correct || 0);
                const acc = ans > 0 ? Math.round((cor / ans) * 100) : 0;
                const roleLbl = getMemberRoleLabel(m.role);
                const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
                return `
                  <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border ${m.uid === uid ? "bg-indigo-50/60 border-indigo-300" : "bg-paper border-[#D8E0EB]"}">
                    <div class="flex items-center gap-3 min-w-0">
                      <span class="w-8 text-center font-black text-base shrink-0">${medal}</span>
                      <img src="${escapeHtml(normalizeCardImg(m.avatarUrl) || DEFAULT_AVATAR)}" onerror="this.src='${DEFAULT_AVATAR}'" class="w-9 h-9 rounded-full object-cover border-2 border-gilded/70 shrink-0" />
                      <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="font-black text-sm text-indigoInk truncate">${escapeHtml(m.name || m.uid)}</span>
                          ${roleLbl ? `<span class="px-1.5 py-0.5 rounded bg-indigoInk text-white text-[10px] font-black">${roleLbl}</span>` : ""}
                          ${m.uid === uid ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-black">我</span>` : ""}
                        </div>
                        <div class="text-[11px] font-bold text-mutedText">答題 ${ans} 題 · 正確率 ${acc}% · 積點 ${Number(st.points || 0)} pts</div>
                      </div>
                    </div>
                    ${m.uid !== uid ? `
                      <button type="button" data-cheer-uid="${escapeHtml(m.uid)}" data-cheer-name="${escapeHtml(m.name || m.uid)}" class="grp-open-cheer px-3.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-black cursor-pointer">
                        📣 送加油 (+2pts)
                      </button>
                    ` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        `;
      } else if (activeTab === "quizzes") {
        const dailyWords = pickDailyChallengeWords(fullBank, activeGroupId, todayKey, Number(meta.dailyQuestionCount || 10));
        const dailyBoard = Object.values(grp.dailyResults?.[todayKey] || {}).sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
        const myDailyDone = grp.dailyResults?.[todayKey]?.[uid];
        const quizzes = Object.values(grp.quizzes || {}).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        const packs = Object.values(grp.sharedPacks || {}).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

        tabBodyHtml = `
          <div class="space-y-5">
            <!-- 1. 每日全組同卷挑戰 -->
            <div class="academy-card p-5 space-y-3 border-t-4 border-t-cinnabar">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 class="font-serif font-black text-lg text-indigoInk"><i class="fa-solid fa-bolt text-cinnabar mr-1.5"></i>每日全組同卷挑戰（${todayKey}）</h3>
                  <p class="text-xs text-mutedText mt-0.5">全組今天考完全相同的 ${dailyWords.length} 題 GEPT 單字卷，完成可同步週榜與集氣目標！</p>
                </div>
                <button type="button" id="grp-start-daily-btn" class="px-5 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-sm shadow-sm cursor-pointer btn-storybook">
                  <i class="fa-solid fa-play mr-1.5"></i>${myDailyDone ? "再挑戰一次今日同卷" : "開始今日同卷挑戰"}
                </button>
              </div>
              ${dailyBoard.length > 0 ? `
                <div class="flex flex-wrap gap-2 pt-2 border-t border-[#E9EFF6]">
                  ${dailyBoard.map((r, i) => `
                    <span class="px-3 py-1 rounded-xl bg-paper border border-[#D8E0EB] text-xs font-bold text-indigoInk">
                      #${i + 1} ${escapeHtml(r.name)}：<strong class="text-cinnabar">${r.score}分</strong> (${r.correct}/${r.total})
                    </span>
                  `).join("")}
                </div>
              ` : `<div class="text-xs text-mutedText">今天還沒人搶頭香，快來當第一名！</div>`}
            </div>

            <!-- 2. 老師小考試題庫 & 成果報表匯出 -->
            <div class="academy-card p-5 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
                <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-clipboard-list text-indigoLight mr-1.5"></i>老師發布小組小考（${quizzes.length} 份）</h3>
                <div class="flex flex-wrap items-center gap-1.5">
                  ${canManage() ? `
                    <button type="button" id="grp-toggle-quiz-form" class="px-3 py-1.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer">
                      <i class="fa-solid fa-plus mr-1"></i>${showPublishQuizForm ? "收合表單" : "發布新小考"}
                    </button>
                    <button type="button" id="grp-export-csv" class="px-3 py-1.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs font-black cursor-pointer">
                      <i class="fa-solid fa-file-csv text-jade mr-1"></i>匯出 CSV
                    </button>
                    <button type="button" id="grp-print-report" class="px-3 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">
                      <i class="fa-solid fa-print mr-1"></i>印 A4 報表
                    </button>
                  ` : ""}
                </div>
              </div>

              ${showPublishQuizForm && canManage() ? `
                <form id="grp-publish-quiz-form" class="p-4 rounded-2xl bg-paper border border-[#CFD9E7] space-y-3">
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input type="text" id="gpq-title" required maxlength="32" placeholder="小考名稱（例如：Unit 3 段考前 10 題小測）" class="px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs sm:text-sm font-bold text-indigoInk" />
                    <input type="text" id="gpq-due" maxlength="16" placeholder="截止日期（選填，如 2026-12-20）" class="px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs sm:text-sm font-bold text-indigoInk" />
                  </div>
                  <textarea id="gpq-words" rows="2" placeholder="貼上指定英文單字（空白／逗號／換行分隔）；若留空則自動從 GEPT 題庫隨機抽 10 題！" class="w-full px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs font-mono text-inkText"></textarea>
                  <button type="submit" class="px-5 py-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black cursor-pointer btn-storybook">立即發布小考</button>
                </form>
              ` : ""}

              ${quizzes.length === 0 ? `<div class="text-xs text-mutedText text-center py-5">老師尚未發布小組小考。</div>` : `
                <div class="space-y-2.5">
                  ${quizzes.map((q) => {
                    const myRes = q.results?.[uid];
                    const doneCnt = Object.keys(q.results || {}).length;
                    return `
                      <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div class="font-black text-sm text-indigoInk">${escapeHtml(q.title)} <span class="text-xs font-mono text-mutedText">(${(q.wordIds || []).length} 題)</span></div>
                          <div class="text-[11px] font-bold text-mutedText mt-0.5">
                            已完成 ${doneCnt}/${members.length} 人 ${q.dueDate ? `· 截止：${escapeHtml(q.dueDate)}` : ""}
                            ${myRes ? `· 我的最高分：<strong class="text-jade">${myRes.bestScore} 分</strong>` : ""}
                          </div>
                        </div>
                        <div class="flex items-center gap-1.5">
                          <button type="button" data-start-quiz="${escapeHtml(q.id)}" class="grp-start-quiz-btn px-4 py-1.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer">
                            ${myRes ? "再考一次" : "開始作答"}
                          </button>
                          ${canManage() ? `<button type="button" data-del-quiz="${escapeHtml(q.id)}" class="grp-del-quiz-btn px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-cinnabar border border-rose-200 text-xs font-bold cursor-pointer"><i class="fa-solid fa-trash"></i></button>` : ""}
                        </div>
                      </div>
                    `;
                  }).join("")}
                </div>
              `}
            </div>

            <!-- 3. 老師共享單字包（一鍵匯入個人自訂題庫） -->
            <div class="academy-card p-5 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
                <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-box-open text-jade mr-1.5"></i>老師共享單字包（一鍵匯入個人自訂題庫）</h3>
                ${canManage() ? `
                  <button type="button" id="grp-toggle-pack-form" class="px-3 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">
                    <i class="fa-solid fa-share-from-square mr-1"></i>${showSharePackForm ? "收合表單" : "發布共享單字包"}
                  </button>
                ` : ""}
              </div>

              ${showSharePackForm && canManage() ? `
                <form id="grp-publish-pack-form" class="p-4 rounded-2xl bg-paper border border-[#CFD9E7] space-y-3">
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input type="text" id="gpp-title" required maxlength="28" placeholder="單字包名稱（例如：段考必背 15 字）" class="px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs sm:text-sm font-bold text-indigoInk" />
                    <input type="text" id="gpp-note" maxlength="60" placeholder="備註說明（選填）" class="px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs sm:text-sm font-bold text-indigoInk" />
                  </div>
                  <textarea id="gpp-words" rows="2" placeholder="貼上英文單字（留空將從題庫隨機精選 15 字）" class="w-full px-3.5 py-2 rounded-xl bg-white border border-[#CFD9E7] text-xs font-mono text-inkText"></textarea>
                  <button type="submit" class="px-5 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer btn-storybook">發布共享單字包</button>
                </form>
              ` : ""}

              ${packs.length === 0 ? `<div class="text-xs text-mutedText text-center py-4">老師尚未分享單字包。</div>` : `
                <div class="space-y-2.5">
                  ${packs.map((pk) => `
                    <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div class="font-black text-sm text-indigoInk">📦 ${escapeHtml(pk.title)} <span class="text-xs font-mono text-mutedText">(${(pk.wordIds || []).length} 字)</span></div>
                        ${pk.note ? `<div class="text-[11px] text-mutedText mt-0.5">${escapeHtml(pk.note)}</div>` : ""}
                      </div>
                      <div class="flex items-center gap-1.5">
                        <button type="button" data-import-pack="${escapeHtml(pk.id)}" class="grp-import-pack-btn px-3.5 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">
                          <i class="fa-solid fa-download mr-1"></i>一鍵匯入自訂題庫
                        </button>
                        ${canManage() ? `<button type="button" data-del-pack="${escapeHtml(pk.id)}" class="grp-del-pack-btn px-2.5 py-1.5 rounded-xl bg-rose-50 text-cinnabar border border-rose-200 text-xs font-bold cursor-pointer"><i class="fa-solid fa-trash"></i></button>` : ""}
                      </div>
                    </div>
                  `).join("")}
                </div>
              `}
            </div>
          </div>
        `;
      } else if (activeTab === "coop_games") {
        tabBodyHtml = `
          <div class="space-y-4">
            <div class="academy-card p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5 bg-gradient-to-r from-white to-paper">
              <div class="flex flex-wrap items-center gap-2">
                ${COOP_GAME_TABS.map((gt) => {
                  const isAct = activeCoopGame === gt.key;
                  const livePlaying = grp?.[gt.roomKey]?.status === "playing";
                  return `
                    <button type="button" data-coop-game="${gt.key}" class="grp-coop-game-btn px-3.5 py-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
                      isAct
                        ? "bg-indigoInk text-white border-indigoInk shadow-sm"
                        : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
                    }">
                      <div>
                        <div class="text-xs sm:text-sm font-black flex items-center gap-1.5">
                          <span>${gt.label}</span>
                          ${livePlaying ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-black ${isAct ? "bg-emerald-400/25 text-emerald-200" : "bg-emerald-100 text-jade"}"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>進行中</span>` : ""}
                        </div>
                        <div class="text-[10px] ${isAct ? "text-slate-200" : "text-mutedText"} font-bold">${gt.sub}</div>
                      </div>
                    </button>
                  `;
                }).join("")}
              </div>
              <span class="text-[11px] font-bold text-mutedText">
                <i class="fa-solid fa-users-gear text-jade mr-1"></i>全組同盤合作・同字只計 1 次
              </span>
            </div>
            <div id="grp-coop-game-slot"></div>
          </div>
        `;
      } else if (activeTab === "wrong") {
        const wrongList = Object.entries(wkNode.wrongCounts || {})
          .map(([id, cnt]) => ({ id, cnt: Number(cnt || 0), item: wordMap.get(id) }))
          .filter((x) => x.cnt > 0 && x.item)
          .sort((a, b) => b.cnt - a.cnt);

        tabBodyHtml = `
          <div class="academy-card p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
              <div>
                <h3 class="font-serif font-black text-lg text-indigoInk"><i class="fa-solid fa-book-medical text-cinnabar mr-1.5"></i>本週全組高頻錯題榜（${wrongList.length} 字）</h3>
                <p class="text-xs text-mutedText mt-0.5">彙整全組最常答錯的 GEPT 單字，可點發音、看詳解、一鍵特訓或列印 A4 紙本檢核表！</p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="grp-train-wrong-btn" ${wrongList.length === 0 ? "disabled" : ""} class="px-4 py-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black cursor-pointer disabled:opacity-40 btn-storybook">
                  <i class="fa-solid fa-dumbbell mr-1"></i>特訓高頻錯題
                </button>
                <button type="button" id="grp-print-wrong-btn" ${wrongList.length === 0 ? "disabled" : ""} class="px-4 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer disabled:opacity-40">
                  <i class="fa-solid fa-print mr-1"></i>印 A4 錯題清單
                </button>
              </div>
            </div>

            ${wrongList.length === 0 ? `
              <div class="py-10 text-center text-xs text-mutedText">本週尚無小組高頻錯題！</div>
            ` : `
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                ${wrongList.map((w, idx) => {
                  const word = getWordText(w.item);
                  const pos = getWordPos(w.item);
                  const zh = getWordZh(w.item);
                  return `
                    <div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-paper border border-[#D8E0EB]">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="font-mono text-xs font-black text-cinnabar">#${idx + 1}</span>
                          <span class="font-black text-sm text-indigoInk">${escapeHtml(word)}</span>
                          ${pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(pos)}</span>` : ""}
                          <span class="px-1.5 py-0.5 rounded-full bg-rose-100 text-cinnabar text-[10px] font-black">錯 ${w.cnt} 次</span>
                        </div>
                        <div class="text-xs text-mutedText truncate mt-0.5">${escapeHtml(zh)}</div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        ${renderSpeakBtnHtml(word, { size: "xs" })}
                        ${renderWordDetailBtnHtml(w.id, { word, label: "詳解", size: "xs" })}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </div>
        `;
      } else if (activeTab === "trade") {
        const myCards = profile.cards || {};
        const tradableCards = Object.values(cardsMeta)
          .filter((c) => c && !c.isSecret)
          .sort((a, b) => (Number(a.sortOrder || 9999) - Number(b.sortOrder || 9999)) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
        const groupedTradableMap = new Map();
        tradableCards.forEach((c) => {
          const cat = c.category || "精選";
          if (!groupedTradableMap.has(cat)) groupedTradableMap.set(cat, []);
          groupedTradableMap.get(cat).push(c);
        });
        const tradableOptgroupsHtml = (prefix = "") => Array.from(groupedTradableMap.entries())
          .map(([cat, list]) => `<optgroup label="${escapeHtml(cat)}">${list.map((c) => `<option value="${escapeHtml(c.id)}">${prefix}${escapeHtml(c.name)} (${escapeHtml(c.id)})</option>`).join("")}</optgroup>`)
          .join("");

        const myDupCards = Object.entries(myCards)
          .filter(([cid, cnt]) => Number(cnt || 0) >= 2 && cardsMeta[cid] && !cardsMeta[cid].isSecret)
          .map(([cid, cnt]) => ({ ...cardsMeta[cid], count: Number(cnt) }));
        const myWishlist = (grp.members?.[uid]?.wishlist || []).filter((cid) => !cardsMeta[cid]?.isSecret);
        const openTrades = Object.values(grp.trades || {}).filter((t) => t && t.status === "open").sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        const otherMembers = members.filter((m) => m.uid !== uid);
        const sentGiftsToday = countUserGiftsSentToday(grp.gifts, uid);

        tabBodyHtml = `
          <div class="space-y-5">
            <div class="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-bold text-amber-900">
              📌 交換規則：休季系列的一般卡（01～12）仍可持續與隊友交換；各系列第 13 張<strong>👑 終極隱藏卡</strong>僅限本人集滿 12 張後親自抽卡獲得，不可贈送或交換！
            </div>
            <!-- 1. 缺卡許願池 -->
            <div class="academy-card p-5 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-star text-gilded mr-1.5"></i>我的缺卡許願池（最多 6 張）</h3>
                  <p class="text-xs text-mutedText">設定你最想收集的一般卡牌，讓有多餘重複卡的隊友可以直接送你或與你交換！</p>
                </div>
                <div class="flex items-center gap-2">
                  <select id="grp-wish-select" class="bg-paper border border-[#CFD9E7] rounded-xl px-3 py-1.5 text-xs font-bold text-indigoInk max-w-[230px]">
                    ${tradableOptgroupsHtml("")}
                  </select>
                  <button type="button" id="grp-wish-add-btn" class="px-3 py-1.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer">加入許願</button>
                </div>
              </div>
              <div class="flex flex-wrap gap-2">
                ${myWishlist.length === 0 ? `<span class="text-xs text-mutedText">目前尚無許願卡。</span>` : myWishlist.map((cid) => {
                  const c = cardsMeta[cid] || { id: cid, name: cid, rarity: "N" };
                  return `
                    <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-xs font-black text-indigoInk">
                      <span class="px-1.5 py-0.5 rounded text-[10px] ${rarityBadgeCls(c.rarity)}">${escapeHtml(c.category || c.rarity)}</span>
                      <span>${escapeHtml(c.name)}</span>
                      <button type="button" data-remove-wish="${escapeHtml(cid)}" class="text-cinnabar hover:underline cursor-pointer">✕</button>
                    </span>
                  `;
                }).join("")}
              </div>
            </div>

            <!-- 2. 重複卡操作（直接送卡 / 上架換卡） -->
            <div class="academy-card p-5 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-gift text-cinnabar mr-1.5"></i>我的可交換重複卡（僅一般卡且持有 ≥ 2 張，永保最後 1 張）</h3>
                <span class="text-xs font-bold text-mutedText">今日已贈卡 ${sentGiftsToday}/${MAX_DAILY_GIFTS} 張</span>
              </div>
              ${myDupCards.length === 0 ? `
                <div class="p-4 rounded-xl bg-paper border border-dashed border-[#CFD9E7] text-xs text-mutedText text-center">
                  目前還沒有重複持有（≥ 2 張）的可交換一般卡！快去做測驗賺點數去「卡牌圖鑑」抽卡吧～
                </div>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div class="p-3.5 rounded-xl bg-paper border border-[#D8E0EB] space-y-2">
                    <div class="text-xs font-black text-indigoInk">🎁 直接贈送 1 張重複卡給隊友</div>
                    <select id="grp-gift-card" class="w-full bg-white border border-[#CFD9E7] rounded-lg px-2.5 py-1.5 text-xs font-bold">
                      ${myDupCards.map((c) => `<option value="${escapeHtml(c.id)}">[${escapeHtml(c.category)}] ${escapeHtml(c.name)}（持有 ${c.count} 張）</option>`).join("")}
                    </select>
                    <select id="grp-gift-target" class="w-full bg-white border border-[#CFD9E7] rounded-lg px-2.5 py-1.5 text-xs font-bold">
                      ${otherMembers.length === 0 ? `<option value="">（尚無其他隊友）</option>` : otherMembers.map((m) => `<option value="${escapeHtml(m.uid)}">${escapeHtml(m.name || m.uid)}</option>`).join("")}
                    </select>
                    <button type="button" id="grp-gift-submit" ${otherMembers.length === 0 ? "disabled" : ""} class="w-full py-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black cursor-pointer disabled:opacity-40">送出卡牌 🎁</button>
                  </div>

                  <div class="p-3.5 rounded-xl bg-paper border border-[#D8E0EB] space-y-2">
                    <div class="text-xs font-black text-indigoInk">🤝 上架重複卡公開交換</div>
                    <select id="grp-trade-offer" class="w-full bg-white border border-[#CFD9E7] rounded-lg px-2.5 py-1.5 text-xs font-bold">
                      ${myDupCards.map((c) => `<option value="${escapeHtml(c.id)}">[${escapeHtml(c.category)}] ${escapeHtml(c.name)}（持有 ${c.count} 張）</option>`).join("")}
                    </select>
                    <select id="grp-trade-want" class="w-full bg-white border border-[#CFD9E7] rounded-lg px-2.5 py-1.5 text-xs font-bold">
                      <option value="${ANY_CARD_ID}">任一張重複卡（不指定）</option>
                      ${tradableOptgroupsHtml("想換：")}
                    </select>
                    <button type="button" id="grp-trade-create" class="w-full py-2 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black cursor-pointer">上架交換掛單</button>
                  </div>
                </div>
              `}
            </div>

            <!-- 3. 小組換卡市集 -->
            <div class="academy-card p-5 space-y-3">
              <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-arrows-rotate text-jade mr-1.5"></i>小組交換看板（進行中 ${openTrades.length} 筆）</h3>
              ${openTrades.length === 0 ? `<div class="text-xs text-mutedText text-center py-5">目前沒有上架中的交換單。</div>` : `
                <div class="space-y-2.5">
                  ${openTrades.map((tr) => `
                    <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] flex flex-wrap items-center justify-between gap-3">
                      <div class="text-xs sm:text-sm">
                        <span class="font-black text-indigoInk">${escapeHtml(tr.fromName)}</span> 拿出
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-black ${rarityBadgeCls(tr.offerRarity)}">${escapeHtml(tr.offerRarity)}</span>
                        <strong>${escapeHtml(tr.offerCardName)}</strong>
                        <span class="text-mutedText mx-1">⇄</span>
                        想換：<strong>${escapeHtml(tr.wantCardName)}</strong>
                      </div>
                      <div>
                        ${tr.fromUid === uid
                          ? `<button type="button" data-cancel-trade="${escapeHtml(tr.id)}" class="grp-cancel-trade px-3 py-1.5 rounded-xl bg-rose-50 text-cinnabar border border-rose-200 text-xs font-black cursor-pointer">撤回掛單</button>`
                          : `<button type="button" data-accept-trade="${escapeHtml(tr.id)}" ${myDupCards.length === 0 ? "disabled" : ""} class="grp-accept-trade px-3.5 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black cursor-pointer disabled:opacity-40">用我的重複卡交換</button>`}
                      </div>
                    </div>
                  `).join("")}
                </div>
              `}
            </div>
          </div>
        `;
      }

      container.innerHTML = `
        <div class="space-y-5 animate-fade-in">
          ${groupsHeroBannerHtml}

          <!-- 小組頂部摘要標頭卡 -->
          <section class="academy-card p-5 border-t-4 border-t-indigoInk space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="seal-stamp text-[11px] px-2.5 py-0.5">GEPT 共學小組</span>
                  ${myRoleBadgeHtml}
                  <span class="px-2.5 py-0.5 rounded-full bg-paperDark border border-[#CFD9E7] text-xs font-mono font-black text-indigoInk">
                    邀請碼：${escapeHtml(meta.inviteCode || "--")}
                  </span>
                  <button type="button" id="grp-copy-invite" class="text-xs font-black text-cinnabar hover:underline cursor-pointer">
                    <i class="fa-regular fa-copy mr-0.5"></i>複製
                  </button>
                </div>
                <h1 class="font-serif text-xl sm:text-2xl font-black text-indigoInk mt-1.5">${escapeHtml(meta.name || "GEPT 共學小組")}</h1>
                ${meta.desc ? `<p class="text-xs text-mutedText mt-0.5">${escapeHtml(meta.desc)}</p>` : ""}
              </div>
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="px-3 py-1.5 rounded-xl bg-paper border border-[#D8E0EB] font-black text-indigoInk">
                  <i class="fa-solid fa-users text-jade mr-1"></i>${members.length} 位組員
                </span>
                <button type="button" id="grp-leave-btn" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-cinnabar font-bold cursor-pointer">
                  退出小組
                </button>
              </div>
            </div>

            <!-- 5 大共學分頁切換列（完全比照成語網站） -->
            <div class="flex flex-wrap gap-1.5 pt-2 border-t border-[#E9EFF6]">
              ${SUB_TABS.map((t) => `
                <button type="button" data-grp-tab="${t.key}" class="grp-tab-btn px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === t.key
                    ? "bg-indigoInk text-white shadow-sm"
                    : "bg-paper hover:bg-paperDark text-indigoInk border border-[#CFD9E7]"
                }">
                  <i class="fa-solid ${t.icon} text-xs"></i>
                  <span>${t.label}</span>
                </button>
              `).join("")}
            </div>
          </section>

          <!-- 分頁主內容 -->
          <div>${tabBodyHtml}</div>
        </div>
      `;

      bindGroupDashboardEvents();

      if (activeTab === "coop_games") {
        container.querySelectorAll(".grp-coop-game-btn").forEach((btn) => {
          btn.onclick = () => {
            const nextGame = btn.getAttribute("data-coop-game");
            if (!nextGame || nextGame === activeCoopGame) return;
            window.SoundFX?.playTap?.();
            activeCoopGame = nextGame;
            render();
          };
        });

        const gameSlot = container.querySelector("#grp-coop-game-slot");
        if (gameSlot) {
          mountedCoopKey = `${activeGroupId}::${activeCoopGame}::${canManage() ? "M" : "S"}::${uid}`;
          if (activeCoopGame === "boggle") {
            this._unmountCoopBoggle = mountCoopBoggleView(gameSlot, {
              groupId: activeGroupId,
              fullBank,
              canManage: canManage(),
              myUid: uid,
              db
            });
          } else if (activeCoopGame === "wordsearch") {
            this._unmountCoopBoggle = mountCoopWordSearchView(gameSlot, {
              groupId: activeGroupId,
              groupName: meta.name || "GEPT 共學小組",
              canManage: canManage(),
              uid,
              membersMap: grp.members || {},
              wordBank: fullBank,
              db
            });
          } else if (activeCoopGame === "crossword") {
            this._unmountCoopBoggle = mountCoopCrosswordView(gameSlot, {
              groupId: activeGroupId,
              canManage: canManage(),
              uid,
              membersMap: grp.members || {},
              wordBank: fullBank,
              db
            });
          }
        }
      }
    };

    const bindEmptyStateEvents = () => {
      const joinForm = container.querySelector("#grp-join-form");
      if (joinForm) {
        joinForm.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const code = container.querySelector("#grp-join-code")?.value || "";
            const res = await joinGroupByInviteCode(code, db);
            setSavedActiveGroupId(res.groupId);
            window.showToast?.("成功加入共學小組！", "success");
            await refreshUserGroups();
          } catch (err) {
            window.showToast?.(err.message || "加入失敗", "error");
          }
        };
      }
      const createForm = container.querySelector("#grp-create-form");
      if (createForm) {
        createForm.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const name = container.querySelector("#grp-create-name")?.value || "";
            const desc = container.querySelector("#grp-create-desc")?.value || "";
            const prefCode = getCachedGroupLicenseAccess().defaultInviteCode || "";
            const res = await createGroup({ name, desc, preferredInviteCode: prefCode }, db);
            setSavedActiveGroupId(res.groupId);
            window.showToast?.(`已建立共學小組「${name}」（邀請碼：${res.inviteCode}）！`, "success");
            await refreshUserGroups();
          } catch (err) {
            window.showToast?.(err.message || "建立失敗", "error");
          }
        };
      }
    };

    const bindGroupDashboardEvents = () => {
      const copyBtn = container.querySelector("#grp-copy-invite");
      if (copyBtn) {
        copyBtn.onclick = () => {
          const code = activeGroup?.meta?.inviteCode || "";
          navigator.clipboard?.writeText(code).catch(() => {});
          window.showToast?.(`已複製小組邀請碼：${code}`, "success");
        };
      }

      const leaveBtn = container.querySelector("#grp-leave-btn");
      if (leaveBtn) {
        leaveBtn.onclick = async () => {
          if (!window.confirm("確定要退出目前的共學小組嗎？")) return;
          await leaveGroup(activeGroupId, db);
          window.showToast?.("已退出共學小組", "info");
          await refreshUserGroups();
        };
      }

      container.querySelectorAll(".grp-tab-btn").forEach((btn) => {
        btn.onclick = () => {
          activeTab = btn.getAttribute("data-grp-tab") || "overview";
          cheerTarget = null;
          window.SoundFX?.playTap?.();
          render();
        };
      });

      // 總覽分頁事件
      const annForm = container.querySelector("#grp-ann-form");
      if (annForm) {
        annForm.onsubmit = async (e) => {
          e.preventDefault();
          await saveLeaderAnnouncement(activeGroupId, container.querySelector("#grp-ann-input")?.value || "", db);
          window.showToast?.("小組置頂公告已更新！", "success");
        };
      }
      const goalForm = container.querySelector("#grp-goal-form");
      if (goalForm) {
        goalForm.onsubmit = async (e) => {
          e.preventDefault();
          await updateWeeklyGoal(activeGroupId, container.querySelector("#grp-goal-input")?.value || 150, db);
          window.showToast?.("本週共同目標已更新！", "success");
        };
      }
      const claimBtn = container.querySelector("#grp-claim-goal-btn");
      if (claimBtn) {
        claimBtn.onclick = async () => {
          try {
            const pts = await claimWeeklyGoalReward(activeGroupId, db);
            window.SoundFX?.playVictory?.();
            window.showToast?.(`🎉 領取全組達標獎勵 +${pts} pts！`, "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      }
      container.querySelectorAll(".grp-react-btn").forEach((btn) => {
        btn.onclick = async () => {
          await toggleFeedReaction(activeGroupId, btn.getAttribute("data-react-ev"), btn.getAttribute("data-react-key"), db);
          window.SoundFX?.playTap?.();
        };
      });

      // 排行榜與加油事件
      container.querySelectorAll("[data-rank-period]").forEach((btn) => {
        btn.onclick = () => { rankPeriod = btn.getAttribute("data-rank-period"); render(); };
      });
      container.querySelectorAll("[data-rank-sort]").forEach((btn) => {
        btn.onclick = () => { rankSort = btn.getAttribute("data-rank-sort"); render(); };
      });
      container.querySelectorAll(".grp-open-cheer").forEach((btn) => {
        btn.onclick = () => {
          cheerTarget = { uid: btn.getAttribute("data-cheer-uid"), name: btn.getAttribute("data-cheer-name") };
          render();
        };
      });
      const cheerCancel = container.querySelector("#grp-cheer-cancel");
      if (cheerCancel) cheerCancel.onclick = () => { cheerTarget = null; render(); };
      container.querySelectorAll("[data-send-cheer]").forEach((btn) => {
        btn.onclick = async () => {
          try {
            const key = btn.getAttribute("data-send-cheer");
            const res = await sendPeerCheer(activeGroupId, { targetUid: cheerTarget.uid, targetName: cheerTarget.name, presetKey: key }, db);
            window.SoundFX?.playCoin?.();
            window.showToast?.(`📣 已送加油給 ${cheerTarget.name}！你獲得 +${res.senderPts} pts！`, "success");
            cheerTarget = null;
            render();
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      });

      // 同卷・任務與題庫事件
      const dailyBtn = container.querySelector("#grp-start-daily-btn");
      if (dailyBtn) {
        dailyBtn.onclick = () => {
          const words = pickDailyChallengeWords(fullBank, activeGroupId, getTaipeiTodayKey(), Number(activeGroup?.meta?.dailyQuestionCount || 10));
          startGroupQuiz({ type: "daily", title: `每日全組同卷（${getTaipeiTodayKey()}）`, words });
        };
      }
      const toggleQuizBtn = container.querySelector("#grp-toggle-quiz-form");
      if (toggleQuizBtn) toggleQuizBtn.onclick = () => { showPublishQuizForm = !showPublishQuizForm; render(); };
      const pubQuizForm = container.querySelector("#grp-publish-quiz-form");
      if (pubQuizForm) {
        pubQuizForm.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const title = container.querySelector("#gpq-title")?.value || "";
            const dueDate = container.querySelector("#gpq-due")?.value || "";
            const rawWords = (container.querySelector("#gpq-words")?.value || "").trim();
            let wordIds = [];
            if (rawWords) {
              const parsed = parseBulkWordText(rawWords, fullBank);
              wordIds = parsed.matched.map((w) => w._idKey);
            } else {
              wordIds = [...fullBank].sort(() => Math.random() - 0.5).slice(0, 10).map((w) => w._idKey);
            }
            await publishGroupQuiz(activeGroupId, { title, wordIds, dueDate }, db);
            showPublishQuizForm = false;
            window.showToast?.("已發布小組小考試題庫！", "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      }
      container.querySelectorAll(".grp-start-quiz-btn").forEach((btn) => {
        btn.onclick = () => {
          const qid = btn.getAttribute("data-start-quiz");
          const q = activeGroup?.quizzes?.[qid];
          if (!q) return;
          const words = (q.wordIds || []).map((id) => wordMap.get(id)).filter(Boolean);
          startGroupQuiz({ type: "quiz", quizId: qid, title: q.title, words });
        };
      });
      container.querySelectorAll(".grp-del-quiz-btn").forEach((btn) => {
        btn.onclick = async () => {
          await deleteGroupQuiz(activeGroupId, btn.getAttribute("data-del-quiz"), db);
          window.showToast?.("已刪除小組小考", "info");
        };
      });

      const csvBtn = container.querySelector("#grp-export-csv");
      if (csvBtn) csvBtn.onclick = () => exportGroupCsv({ group: activeGroup });
      const printRepBtn = container.querySelector("#grp-print-report");
      if (printRepBtn) printRepBtn.onclick = () => printGroupReportA4({ group: activeGroup, wordMap });

      const togglePackBtn = container.querySelector("#grp-toggle-pack-form");
      if (togglePackBtn) togglePackBtn.onclick = () => { showSharePackForm = !showSharePackForm; render(); };
      const pubPackForm = container.querySelector("#grp-publish-pack-form");
      if (pubPackForm) {
        pubPackForm.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const title = container.querySelector("#gpp-title")?.value || "";
            const note = container.querySelector("#gpp-note")?.value || "";
            const rawWords = (container.querySelector("#gpp-words")?.value || "").trim();
            let wordIds = [];
            if (rawWords) {
              wordIds = parseBulkWordText(rawWords, fullBank).matched.map((w) => w._idKey);
            } else {
              wordIds = [...fullBank].sort(() => Math.random() - 0.5).slice(0, 15).map((w) => w._idKey);
            }
            await publishGroupLibraryPack(activeGroupId, { title, note, wordIds }, db);
            showSharePackForm = false;
            window.showToast?.("已發布共享單字包！", "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      }
      container.querySelectorAll(".grp-import-pack-btn").forEach((btn) => {
        btn.onclick = async () => {
          const pk = activeGroup?.sharedPacks?.[btn.getAttribute("data-import-pack")];
          if (!pk) return;
          try {
            const uid = getUid();
            const st = await loadWordMasteryState(uid, db);
            let cfg = st.config;
            const created = createBatchGroup(cfg, pk.title);
            if (!created.ok) {
              window.showToast?.(created.reason || "自訂題庫已達 20 組上限，請先至個人資料整理題庫！", "warn");
              return;
            }
            cfg = created.config;
            const added = addWordsBulkToActiveBatch(cfg, pk.wordIds || []);
            cfg = await saveMasteryConfig(uid, db, added.config);
            window.SoundFX?.playVictory?.();
            window.showToast?.(`已建立個人自訂題庫「${pk.title}」並匯入 ${added.addedCount} 個單字！`, "success");
          } catch (err) {
            window.showToast?.(err.message || "匯入失敗", "error");
          }
        };
      });
      container.querySelectorAll(".grp-del-pack-btn").forEach((btn) => {
        btn.onclick = async () => {
          await deleteGroupLibraryPack(activeGroupId, btn.getAttribute("data-del-pack"), db);
          window.showToast?.("已刪除共享單字包", "info");
        };
      });

      // 小組錯題榜事件
      const trainWrongBtn = container.querySelector("#grp-train-wrong-btn");
      if (trainWrongBtn) {
        trainWrongBtn.onclick = () => {
          const wk = activeGroup?.stats?.weekly?.[getTaipeiWeekKey()] || {};
          const words = Object.entries(wk.wrongCounts || {})
            .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
            .slice(0, 10)
            .map(([id]) => wordMap.get(id))
            .filter(Boolean);
          startGroupQuiz({ type: "wrong", title: "小組高頻錯題特訓", words });
        };
      }
      const printWrongBtn = container.querySelector("#grp-print-wrong-btn");
      if (printWrongBtn) {
        printWrongBtn.onclick = () => {
          const wk = activeGroup?.stats?.weekly?.[getTaipeiWeekKey()] || {};
          const items = Object.entries(wk.wrongCounts || {})
            .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
            .map(([id, cnt]) => {
              const w = wordMap.get(id);
              return w ? { word: getWordText(w), pos: getWordPos(w), statusText: `全組錯 ${cnt} 次` } : null;
            })
            .filter(Boolean);
          printWordListA4({
            title: `${activeGroup?.meta?.name || "共學小組"}・本週高頻錯題檢核表`,
            subtitle: "純英文單字清單（方便複習與聽寫抽考）",
            userId: getUid(),
            sections: [{ heading: "全組高頻錯題 Top 清單", items }]
          });
        };
      }

      // 卡牌互助事件
      const wishAddBtn = container.querySelector("#grp-wish-add-btn");
      if (wishAddBtn) {
        wishAddBtn.onclick = async () => {
          const cid = container.querySelector("#grp-wish-select")?.value;
          const cur = activeGroup?.members?.[getUid()]?.wishlist || [];
          await updateMemberWishlist(activeGroupId, [...cur, cid], db);
          window.showToast?.("已更新缺卡許願池！", "success");
        };
      }
      container.querySelectorAll("[data-remove-wish]").forEach((btn) => {
        btn.onclick = async () => {
          const rm = btn.getAttribute("data-remove-wish");
          const cur = (activeGroup?.members?.[getUid()]?.wishlist || []).filter((id) => id !== rm);
          await updateMemberWishlist(activeGroupId, cur, db);
        };
      });
      const giftSubmit = container.querySelector("#grp-gift-submit");
      if (giftSubmit) {
        giftSubmit.onclick = async () => {
          try {
            const cid = container.querySelector("#grp-gift-card")?.value;
            const tuid = container.querySelector("#grp-gift-target")?.value;
            const targetName = activeGroup?.members?.[tuid]?.name || tuid;
            await sendDirectCardGift(activeGroupId, { card: cardsMeta[cid], targetUid: tuid, targetName, allGifts: activeGroup?.gifts, cardsMeta }, db);
            window.SoundFX?.playVictory?.();
            window.showToast?.(`🎁 已送出「${cardsMeta[cid]?.name || cid}」給 ${targetName}！`, "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      }
      const tradeCreate = container.querySelector("#grp-trade-create");
      if (tradeCreate) {
        tradeCreate.onclick = async () => {
          try {
            const oid = container.querySelector("#grp-trade-offer")?.value;
            const wid = container.querySelector("#grp-trade-want")?.value;
            await createTradeOffer(activeGroupId, { offerCard: cardsMeta[oid], wantCard: wid === ANY_CARD_ID ? null : cardsMeta[wid], cardsMeta }, db);
            window.showToast?.("已上架交換掛單！", "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      }
      container.querySelectorAll(".grp-cancel-trade").forEach((btn) => {
        btn.onclick = async () => {
          await cancelTradeOffer(activeGroupId, btn.getAttribute("data-cancel-trade"), db);
          window.showToast?.("已撤回掛單並歸還卡牌", "info");
        };
      });
      container.querySelectorAll(".grp-accept-trade").forEach((btn) => {
        btn.onclick = async () => {
          try {
            const myCards = getProfile().cards || {};
            const tid = btn.getAttribute("data-accept-trade");
            const tradeObj = activeGroup?.trades?.[tid];
            let chosenEntry = null;
            if (tradeObj?.wantCardId && tradeObj.wantCardId !== ANY_CARD_ID && Number(myCards[tradeObj.wantCardId] || 0) >= 2 && !cardsMeta[tradeObj.wantCardId]?.isSecret) {
              chosenEntry = [tradeObj.wantCardId, myCards[tradeObj.wantCardId]];
            } else {
              chosenEntry = Object.entries(myCards).find(([cid, cnt]) => Number(cnt || 0) >= 2 && cardsMeta[cid] && !cardsMeta[cid].isSecret);
            }
            if (!chosenEntry) { window.showToast?.("你沒有可交換的重複一般卡（≥ 2 張，且隱藏卡不可交換）", "warn"); return; }
            await acceptTradeOffer(activeGroupId, tid, cardsMeta[chosenEntry[0]], db, cardsMeta);
            window.SoundFX?.playVictory?.();
            window.showToast?.("🤝 卡牌交換成功！已自動入庫！", "success");
          } catch (err) {
            window.showToast?.(err.message, "warn");
          }
        };
      });
    };

    const bindQuizRunnerEvents = () => {
      const s = activeQuizSession;
      if (!s) return;
      const exitBtn = container.querySelector("#gq-exit-btn");
      if (exitBtn) exitBtn.onclick = () => { activeQuizSession = null; render(); };
      const abortBtn = container.querySelector("#gq-abort-btn");
      if (abortBtn) abortBtn.onclick = () => { stopEnglishSpeech(); activeQuizSession = null; render(); };

      container.querySelectorAll(".gq-opt-btn").forEach((btn) => {
        btn.onclick = () => {
          if (s.answered) return;
          window.SoundFX?.playTap?.();
          s.selectedOpt = btn.getAttribute("data-gq-opt");
          render();
        };
      });
      const confirmBtn = container.querySelector("#gq-confirm-btn");
      if (confirmBtn) {
        confirmBtn.onclick = (e) => {
          e.stopPropagation();
          if (s.answered || !s.selectedOpt) return;
          s.answered = true;
          const cur = s.items[s.index];
          const ok = s.selectedOpt === getWordZh(cur);
          if (ok) { s.correct++; window.SoundFX?.playCorrect?.(); }
          else { s.wrongIds.push(cur._idKey); window.SoundFX?.playWrong?.(); }
          speakEnglish(getWordText(cur), { rate: getSpeechRate(), userInitiated: false });
          render();
        };
      }
      const nextBtn = container.querySelector("#gq-next-btn");
      if (nextBtn) {
        nextBtn.onclick = async () => {
          stopEnglishSpeech();
          s.index++;
          if (s.index >= s.items.length) {
            s.finished = true;
            const earned = s.correct * 5;
            await recordGroupQuizStats(activeGroupId, {
              type: s.type,
              quizId: s.quizId,
              quizTitle: s.title,
              answered: s.items.length,
              correct: s.correct,
              wrongWordIds: s.wrongIds,
              earnedPoints: earned
            }, db);
            window.SoundFX?.playVictory?.();
            render();
            return;
          }
          s.answered = false;
          s.selectedOpt = null;
          s.options = s.buildOptions(s.items[s.index]);
          render();
        };
      }
    };

    await refreshUserGroups();
  }
};

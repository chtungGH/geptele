// modules/groups/coopBoggleView.js?v=20261210k
// GEPT Oxford Club — 共學小組「合作 Boggle」即時多人協作視圖
// 規則：
// - 同一個字全組只算 1 次（先搶先贏冠名得分）
// - 僅老師／管理人可開新盤或提前結束盤面；組員可自由旋轉自己視角（不干擾他人）
// - 顯示即時連線狀態燈、目前在線隊友列、5 顆圓環進度圈 ＋ 團隊里程碑寶箱 ＋ 高密度緊湊單字膠囊（懸停看中文與找到者、點擊 GEPT 開詳解）

import {
  escapeHtml,
  getFirebaseDb
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { getWordZh } from "../../assets/js/wordMastery.js?v=20261212a";
import {
  loadExternalDict,
  lookupExternalWordSync,
  makeExternalIdKey
} from "../../assets/js/externalDict.js?v=20261217a";
import { normalizeCardImg } from "../../assets/js/groupTrade.js?v=20261212c";
import {
  BOGGLE_SIZES,
  buildBoggleDictionaryAsync,
  generateBoggleBoard,
  solveBoggleBoard,
  rotateBoggleBoardCW,
  findPathForPrefixOnBoard,
  calcBoggleWordScore,
  areCellsAdjacent
} from "../../assets/js/boggleEngine.js?v=20261212a";
import {
  COOP_MILESTONES,
  COOP_TIME_MODES,
  getServerNowMs,
  subscribeCoopBoggleRoom,
  enterCoopBogglePresence,
  startNewCoopBoggleRoom,
  claimCoopBoggleWord,
  finishCoopBoggleRoom,
  claimCoopMilestoneReward
} from "../../assets/js/groupBoggleStore.js?v=20261212c";

const DEFAULT_AVATAR = "./assets/img/oxford/mascot-corgi.jpg";

const COOP_PLAYER_COLORS = [
  { card: "bg-emerald-50 hover:bg-emerald-100 border-emerald-400 text-emerald-950", badge: "bg-emerald-50 border-emerald-300", dot: "bg-emerald-500" },
  { card: "bg-sky-50 hover:bg-sky-100 border-sky-400 text-sky-950", badge: "bg-sky-50 border-sky-300", dot: "bg-sky-500" },
  { card: "bg-amber-50 hover:bg-amber-100 border-amber-400 text-amber-950", badge: "bg-amber-50 border-amber-300", dot: "bg-amber-500" },
  { card: "bg-violet-50 hover:bg-violet-100 border-violet-400 text-violet-950", badge: "bg-violet-50 border-violet-300", dot: "bg-violet-500" },
  { card: "bg-rose-50 hover:bg-rose-100 border-rose-400 text-rose-950", badge: "bg-rose-50 border-rose-300", dot: "bg-rose-500" },
  { card: "bg-teal-50 hover:bg-teal-100 border-teal-400 text-teal-950", badge: "bg-teal-50 border-teal-300", dot: "bg-teal-500" },
  { card: "bg-indigo-50 hover:bg-indigo-100 border-indigo-400 text-indigo-950", badge: "bg-indigo-50 border-indigo-300", dot: "bg-indigo-500" },
  { card: "bg-orange-50 hover:bg-orange-100 border-orange-400 text-orange-950", badge: "bg-orange-50 border-orange-300", dot: "bg-orange-500" }
];

function buildPlayerColorMap(onlineList = [], foundList = [], myUid = "") {
  const uids = new Set();
  if (myUid) uids.add(myUid);
  onlineList.forEach((u) => { if (u?.uid) uids.add(u.uid); });
  foundList.forEach((f) => { if (f?.uid) uids.add(f.uid); });
  const sorted = [...uids].sort((a, b) => {
    if (a === myUid) return -1;
    if (b === myUid) return 1;
    return String(a).localeCompare(String(b));
  });
  const map = new Map();
  sorted.forEach((uid, idx) => {
    map.set(uid, COOP_PLAYER_COLORS[idx % COOP_PLAYER_COLORS.length]);
  });
  return map;
}

let cachedBankRef = null;
let cachedDict = null;

async function getDict(wordBank) {
  if (cachedBankRef === wordBank && cachedDict) return cachedDict;
  cachedBankRef = wordBank;
  cachedDict = await buildBoggleDictionaryAsync(wordBank);
  return cachedDict;
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function buildBoardFromLetters(letters, dict) {
  const clean = String(letters || "").toUpperCase().replace(/[^A-Z]/g, "");
  const size = clean.length === 9 ? 3 : (clean.length === 16 ? 4 : 0);
  if (!size) return null;
  const grid = [];
  for (let r = 0; r < size; r++) {
    const row = [];
    for (let c = 0; c < size; c++) row.push(clean[r * size + c]);
    grid.push(row);
  }
  const solutionsMap = solveBoggleBoard(grid, dict.trieRoot);
  const byLength = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  for (const w of solutionsMap.keys()) {
    byLength[Math.min(7, Math.max(3, w.length))]++;
  }
  return {
    size,
    grid,
    solutionsMap,
    entries: dict.entries,
    totalWords: solutionsMap.size,
    byLength
  };
}

/**
 * 掛載共學小組合作 Boggle 元件，回傳 unmount 清理函式
 */
export function mountCoopBoggleView(slotEl, {
  groupId,
  fullBank = [],
  canManage = false,
  myUid = "50TEST",
  db = getFirebaseDb()
} = {}) {
  if (!slotEl || !groupId) return () => {};

  let unmounted = false;
  let dict = null;
  let room = null;
  let connState = "online"; // "online" | "reconnecting"
  let cachedRoomId = "";
  let baseBoard = null;
  let displayBoard = null;
  let localRotations = 0;

  let selectedSize = 4;
  let selectedModeSec = "0";
  let selectedPath = [];
  let typedBuffer = "";
  let submittingWord = "";
  let statusBanner = { text: "全組合作挖字中！拖曳、逐格點擊或直接鍵盤打字（至少 3 字母）", tone: "muted" };
  let lastNotifiedEventAt = 0;

  let reviewFilter = "all"; // "all" | "found" | "missed"
  let reviewActiveWord = "";
  let reviewPath = [];

  let pointerActive = false;
  let pointerDownCell = null;
  let dragDidMove = false;
  let pendingRenderAfterDrag = false;

  let clockInterval = null;
  let unsubRoom = null;
  let leavePresence = null;
  let lastRoomSig = "";

  const buildRoomSig = (r) => {
    if (!r) return "null";
    const onlineSig = Object.values(r.online || {})
      .map((u) => `${u?.uid || ""}:${u?.name || ""}:${u?.avatarUrl || ""}`)
      .sort()
      .join("|");
    return JSON.stringify({
      id: r.id || "",
      status: r.status || "",
      letters: r.letters || "",
      endAt: r.endAt || 0,
      found: r.found || null,
      rewardClaimed: r.rewardClaimed || null,
      lastEvent: r.lastEvent || null,
      onlineSig
    });
  };

  const preserveScroll = (fn) => {
    const hadContent = slotEl.children.length > 0;
    const prevX = window.scrollX || 0;
    const prevY = window.scrollY || 0;
    const listScrolls = hadContent
      ? Array.from(slotEl.querySelectorAll(".overflow-y-auto")).map((el) => el.scrollTop)
      : [];
    fn();
    if (hadContent) {
      slotEl.querySelectorAll(".overflow-y-auto").forEach((el, i) => {
        if (typeof listScrolls[i] === "number") el.scrollTop = listScrolls[i];
      });
      if (prevY > 0 || prevX > 0) {
        try {
          window.scrollTo({ left: prevX, top: prevY, behavior: "instant" });
        } catch {
          window.scrollTo(prevX, prevY);
        }
        requestAnimationFrame(() => {
          if (unmounted) return;
          if (Math.abs((window.scrollY || 0) - prevY) > 2) {
            try {
              window.scrollTo({ left: prevX, top: prevY, behavior: "instant" });
            } catch {
              window.scrollTo(prevX, prevY);
            }
          }
        });
      }
    }
  };

  const removeHoverTooltip = () => {
    document.getElementById("coop-bg-hover-tip")?.remove();
  };

  const showHoverTooltip = (anchorEl, text) => {
    removeHoverTooltip();
    const clean = String(text || "").trim();
    if (!anchorEl || !clean) return;
    const tip = document.createElement("div");
    tip.id = "coop-bg-hover-tip";
    tip.className = "fixed z-[115] pointer-events-none px-3 py-1.5 rounded-xl bg-indigoInk text-white text-xs font-bold shadow-xl border border-amber-300/60 max-w-[280px] text-center leading-snug animate-fade-in";
    tip.textContent = clean;
    document.body.appendChild(tip);

    const rect = anchorEl.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, left));
    let top = rect.top - tipRect.height - 8;
    if (top < 8) top = rect.bottom + 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };

  const rebuildDisplayBoard = () => {
    if (!baseBoard) { displayBoard = null; return; }
    let b = baseBoard;
    for (let i = 0; i < localRotations; i++) b = rotateBoggleBoardCW(b);
    displayBoard = b;
  };

  const syncBoardForRoom = () => {
    if (!room || !dict || !room.letters) {
      cachedRoomId = "";
      baseBoard = null;
      displayBoard = null;
      return;
    }
    if (cachedRoomId !== room.id) {
      cachedRoomId = room.id;
      localRotations = 0;
      selectedPath = [];
      typedBuffer = "";
      reviewActiveWord = "";
      reviewPath = [];
      reviewFilter = "all";
      baseBoard = buildBoardFromLetters(room.letters, dict);
      rebuildDisplayBoard();
      statusBanner = { text: "全組合作挖字中！拖曳、逐格點擊或直接鍵盤打字（至少 3 字母）", tone: "muted" };
    }
  };

  const getSelectedWordStr = () => {
    if (!displayBoard) return "";
    if (selectedPath.length > 0) return selectedPath.map((p) => displayBoard.grid[p.r][p.c]).join("");
    return typedBuffer;
  };

  const computeSvgPoints = (arr) => {
    if (!Array.isArray(arr) || arr.length < 2) return "";
    return arr.map((p) => `${p.c * 100 + 50},${p.r * 100 + 50}`).join(" ");
  };

  const updateInteractiveBoardDOM = () => {
    if (!displayBoard || !room) return;
    const isFinished = room.status === "finished";
    const activePath = isFinished ? reviewPath : selectedPath;
    const pathIdx = new Map();
    activePath.forEach((p, idx) => pathIdx.set(`${p.r}_${p.c}`, idx));
    const lastCell = activePath.length > 0 ? activePath[activePath.length - 1] : null;
    const foundMap = room.found || {};

    const poly = slotEl.querySelector("#cbg-svg-poly");
    if (poly) poly.setAttribute("points", computeSvgPoints(activePath));

    slotEl.querySelectorAll("[data-cbg-r]").forEach((tile) => {
      const r = Number(tile.getAttribute("data-cbg-r"));
      const c = Number(tile.getAttribute("data-cbg-c"));
      const key = `${r}_${c}`;
      const idx = pathIdx.has(key) ? pathIdx.get(key) : -1;
      const isSel = idx !== -1;
      const isLast = Boolean(lastCell && lastCell.r === r && lastCell.c === c);
      const isAdj = Boolean(!isFinished && !isSel && lastCell && areCellsAdjacent(lastCell, { r, c }));

      const stepEl = tile.querySelector(".cbg-step-num");
      if (stepEl) {
        if (isSel) { stepEl.textContent = String(idx + 1); stepEl.classList.remove("hidden"); }
        else { stepEl.textContent = ""; stepEl.classList.add("hidden"); }
      }

      let cls = "bg-white border-[#CFD9E7] border-b-[#B5C4D8] text-indigoInk hover:border-indigoInk/60";
      if (isFinished && isSel) {
        const wasFound = Boolean(foundMap[reviewActiveWord]);
        cls = wasFound
          ? "bg-jade border-emerald-800 border-b-emerald-950 text-white scale-[1.04] shadow-md ring-2 ring-amber-300"
          : "bg-indigoLight border-indigoInk border-b-slate-900 text-white scale-[1.04] shadow-md ring-2 ring-amber-300";
      } else if (isSel) {
        cls = isLast
          ? "bg-indigoInk border-amber-400 border-b-slate-950 text-white scale-[1.05] shadow-lg ring-2 ring-amber-400/90"
          : "bg-indigoInk border-indigoInk border-b-slate-950 text-white scale-[1.02] shadow-md";
      } else if (isAdj) {
        cls = "bg-amber-50/90 border-amber-300 border-b-amber-400 text-indigoInk";
      }

      const tileTextCls = displayBoard.size === 3 ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl";
      tile.className = `relative z-20 aspect-square rounded-2xl border-2 border-b-4 font-serif ${tileTextCls} font-black flex items-center justify-center select-none cursor-pointer transition-transform duration-100 ${cls}`;
    });

    const curWord = getSelectedWordStr();
    const wdEl = slotEl.querySelector("#cbg-current-word");
    const ptEl = slotEl.querySelector("#cbg-current-pts");
    const stEl = slotEl.querySelector("#cbg-status-banner");
    if (wdEl) {
      wdEl.textContent = curWord ? curWord.split("").join(" ") : "—";
      wdEl.className = curWord ? "font-mono text-xl sm:text-2xl font-black tracking-widest text-indigoInk" : "font-mono text-lg font-bold text-slate-300";
    }
    if (ptEl) {
      const p = calcBoggleWordScore(curWord);
      ptEl.textContent = curWord.length >= 3 ? `+${p}分` : "";
      ptEl.classList.toggle("hidden", curWord.length < 3);
    }
    if (stEl) {
      const toneCls = statusBanner.tone === "success"
        ? "bg-emerald-50 border-emerald-300 text-jade"
        : statusBanner.tone === "error"
          ? "bg-rose-50 border-rose-200 text-cinnabar"
          : statusBanner.tone === "warn"
            ? "bg-amber-50 border-amber-300 text-amber-900"
            : statusBanner.tone === "teammate"
              ? "bg-sky-50 border-sky-300 text-indigoInk"
              : "bg-paper border-[#D8E0EB] text-mutedText";
      stEl.className = `px-3.5 py-2 rounded-xl border text-xs font-black text-center transition ${toneCls}`;
      stEl.textContent = statusBanner.text;
    }
  };

  const submitCurrentWord = async () => {
    if (!room || room.status !== "playing" || !displayBoard) return;
    const wordUpper = getSelectedWordStr().toUpperCase().replace(/[^A-Z]/g, "");
    selectedPath = [];
    typedBuffer = "";

    if (!wordUpper) { updateInteractiveBoardDOM(); return; }
    if (wordUpper.length < 3) {
      statusBanner = { text: `「${wordUpper}」太短了，至少需要 3 個字母！`, tone: "warn" };
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    if (connState === "reconnecting") {
      statusBanner = { text: "🟡 目前網路重連中，待連線恢復即可送出單字！", tone: "warn" };
      updateInteractiveBoardDOM();
      return;
    }

    const foundMap = room.found || {};
    if (foundMap[wordUpper]) {
      const who = foundMap[wordUpper].uid === myUid ? "你" : (foundMap[wordUpper].name || "隊友");
      statusBanner = { text: `⚡「${wordUpper.toLowerCase()}」已經被 ${who} 搶先找到囉，快挖別的字！`, tone: "warn" };
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    if (!displayBoard.solutionsMap.has(wordUpper)) {
      statusBanner = { text: `「${wordUpper.toLowerCase()}」不在本盤合法單字中`, tone: "error" };
      window.SoundFX?.playWrong?.();
      updateInteractiveBoardDOM();
      return;
    }

    if (submittingWord === wordUpper) return;
    submittingWord = wordUpper;
    const pts = calcBoggleWordScore(wordUpper);
    statusBanner = { text: `⏳ 正在同步「${wordUpper.toLowerCase()}」...`, tone: "muted" };
    updateInteractiveBoardDOM();

    try {
      const res = await claimCoopBoggleWord(groupId, { wordUpper, score: pts }, db);
      submittingWord = "";
      if (res.ok) {
        const entry = displayBoard.entries.get(wordUpper);
        const zh = entry?.item ? getWordZh(entry.item) : "";
        statusBanner = {
          text: `🎉 你搶先找到 ${entry?.display || wordUpper.toLowerCase()}${zh ? `（${zh}）` : ""}！+${pts} 分`,
          tone: "success"
        };
        window.SoundFX?.playCorrect?.();
        // 若全組已把全盤找齊，自動結算
        if (Object.keys(room?.found || {}).length >= displayBoard.totalWords) {
          finishCoopBoggleRoom(groupId, { forceByTimeoutOrClear: true }, db).catch(() => {});
        }
      } else if (res.reason === "already_claimed") {
        const who = res.claimedBy?.uid === myUid ? "你" : (res.claimedBy?.name || "隊友");
        statusBanner = { text: `⚡ 慢了一步！「${wordUpper.toLowerCase()}」剛剛被 ${who} 先找到囉！`, tone: "warn" };
        window.SoundFX?.playTap?.();
      }
    } catch {
      submittingWord = "";
      statusBanner = { text: "🟡 網路暫時不穩，未能送出，請稍後再試一次", tone: "error" };
    }
    updateInteractiveBoardDOM();
  };

  const handlePointerUp = () => {
    if (!pointerActive) return;
    pointerActive = false;
    const startCell = pointerDownCell;
    const moved = dragDidMove;
    pointerDownCell = null;
    dragDidMove = false;

    if (pendingRenderAfterDrag) {
      pendingRenderAfterDrag = false;
      render();
    }

    if (!room || room.status !== "playing" || !displayBoard || !startCell) return;

    if (moved) {
      submitCurrentWord();
      return;
    }

    typedBuffer = "";
    const len = selectedPath.length;
    if (len === 0) {
      selectedPath = [startCell];
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    const last = selectedPath[len - 1];
    if (last.r === startCell.r && last.c === startCell.c) {
      if (len >= 3) submitCurrentWord();
      else { selectedPath = []; updateInteractiveBoardDOM(); }
      return;
    }
    if (len >= 2 && selectedPath[len - 2].r === startCell.r && selectedPath[len - 2].c === startCell.c) {
      selectedPath.pop();
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }
    const alreadyIn = selectedPath.some((p) => p.r === startCell.r && p.c === startCell.c);
    if (!alreadyIn && areCellsAdjacent(last, startCell)) {
      selectedPath.push(startCell);
      window.SoundFX?.playTap?.();
      updateInteractiveBoardDOM();
      return;
    }

    selectedPath = [startCell];
    window.SoundFX?.playTap?.();
    updateInteractiveBoardDOM();
    });
  };

  const handleKeydown = (e) => {
    if (unmounted || !room || room.status !== "playing" || !displayBoard) return;
    if (document.getElementById("gept-word-detail-modal")) return;
    const tag = String(e.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (/^[a-zA-Z]$/.test(e.key)) {
      e.preventDefault();
      const nextStr = (typedBuffer || getSelectedWordStr()) + e.key.toUpperCase();
      const matched = findPathForPrefixOnBoard(displayBoard.grid, nextStr);
      if (matched.length > 0) {
        typedBuffer = nextStr;
        selectedPath = matched;
        window.SoundFX?.playTap?.();
        updateInteractiveBoardDOM();
      } else {
        statusBanner = { text: `盤面上沒有相鄰路徑可接出「${nextStr}」`, tone: "warn" };
        updateInteractiveBoardDOM();
      }
    } else if (e.key === "Backspace") {
      e.preventDefault();
      const cur = typedBuffer || getSelectedWordStr();
      if (cur.length > 0) {
        const nextStr = cur.slice(0, -1);
        typedBuffer = nextStr;
        selectedPath = nextStr ? findPathForPrefixOnBoard(displayBoard.grid, nextStr) : [];
        updateInteractiveBoardDOM();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      submitCurrentWord();
    } else if (e.key === "Escape") {
      e.preventDefault();
      selectedPath = [];
      typedBuffer = "";
      updateInteractiveBoardDOM();
    }
  };

  const startClockTicker = () => {
    if (clockInterval) clearInterval(clockInterval);
    clockInterval = setInterval(() => {
      if (unmounted || !room || room.status !== "playing") return;
      const clockEl = slotEl.querySelector("#cbg-clock-text");
      const clockPill = slotEl.querySelector("#cbg-clock-pill");
      const now = getServerNowMs();
      if (Number(room.endAt || 0) > 0) {
        const rem = Math.max(0, Math.ceil((Number(room.endAt) - now) / 1000));
        if (clockEl) clockEl.textContent = formatClock(rem);
        if (clockPill) {
          clockPill.className = rem <= 15
            ? "px-3 py-1 rounded-full border text-xs font-mono font-black bg-rose-100 border-cinnabar text-cinnabar animate-pulse"
            : "px-3 py-1 rounded-full border text-xs font-mono font-black bg-paperDark border-[#CFD9E7] text-indigoInk";
        }
        if (rem <= 0) {
          finishCoopBoggleRoom(groupId, { forceByTimeoutOrClear: true }, db).catch(() => {});
        }
      } else {
        const elap = Math.max(0, Math.floor((now - Number(room.createdAt || now)) / 1000));
        if (clockEl) clockEl.textContent = formatClock(elap);
      }
    }, 1000);
  };

  const renderConnBadge = () => {
    if (connState === "reconnecting") {
      return `<span class="px-2.5 py-1 rounded-full bg-amber-100 border border-amber-400 text-amber-950 text-[11px] font-black animate-pulse"><i class="fa-solid fa-wifi mr-1"></i>網路重連中...</span>`;
    }
    return `<span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-jade text-[11px] font-black"><i class="fa-solid fa-circle text-[7px] mr-1"></i>雲端即時同步</span>`;
  };

  const render = () => {
    if (unmounted) return;
    if (!dict) {
      slotEl.innerHTML = `
        <div class="academy-card p-10 text-center space-y-2 text-xs font-bold text-mutedText">
          <div class="w-8 h-8 border-4 border-slate-200 border-t-indigoInk rounded-full animate-spin mx-auto"></div>
          <p>正在載入 22,623 字標準英文詞典並同步小組合作房...</p>
        </div>
      `;
      return;
    }

    syncBoardForRoom();

    // 尚無進行中盤面
    if (!room || !displayBoard) {
      slotEl.innerHTML = `
        <div class="academy-card p-6 sm:p-8 text-center space-y-4">
          <div class="flex justify-center">${renderConnBadge()}</div>
          <div class="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 text-cinnabar flex items-center justify-center text-2xl mx-auto">
            <i class="fa-solid fa-table-cells"></i>
          </div>
          <div class="space-y-1">
            <h3 class="font-serif text-xl font-black text-indigoInk">共學小組・3×3 / 4×4 合作 Boggle</h3>
            <p class="text-xs sm:text-sm text-mutedText max-w-md mx-auto leading-relaxed">
              全組線上夥伴共用同一張 3×3 或 4×4 字母盤分工尋字！同一個單字全組只算 1 次，先搶到者冠名得分，一起把 3～7+ 字的進度圓環填滿領寶箱！
            </p>
          </div>
          ${canManage ? `
            <div class="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <select id="cbg-empty-size" class="bg-paper border border-[#CFD9E7] rounded-xl px-3 py-2.5 text-xs sm:text-sm font-black text-indigoInk cursor-pointer">
                ${BOGGLE_SIZES.map((s) => `<option value="${s.size}" ${s.size === selectedSize ? "selected" : ""}>${s.label}</option>`).join("")}
              </select>
              <select id="cbg-empty-mode" class="bg-paper border border-[#CFD9E7] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-black text-indigoInk cursor-pointer">
                ${COOP_TIME_MODES.map((m) => `<option value="${m.key}" ${m.key === selectedModeSec ? "selected" : ""}>${m.label}</option>`).join("")}
              </select>
              <button type="button" id="cbg-empty-start" ${connState === "reconnecting" ? "disabled" : ""} class="px-6 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black text-sm shadow cursor-pointer btn-storybook disabled:opacity-40">
                <i class="fa-solid fa-play mr-1.5"></i>開啟小組合作盤面
              </button>
            </div>
          ` : `
            <div class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-black text-amber-950">
              <i class="fa-solid fa-chalkboard-user text-amber-700"></i>
              <span>目前尚未開盤，請等待老師或小組管理人開啟新的合作 Boggle 盤面！</span>
            </div>
          `}
        </div>
      `;

      const emptySizeSel = slotEl.querySelector("#cbg-empty-size");
      if (emptySizeSel) emptySizeSel.onchange = () => { selectedSize = Number(emptySizeSel.value) === 3 ? 3 : 4; };
      const modeSel = slotEl.querySelector("#cbg-empty-mode");
      if (modeSel) modeSel.onchange = () => { selectedModeSec = modeSel.value; };
      const startBtn = slotEl.querySelector("#cbg-empty-start");
      if (startBtn) {
        startBtn.onclick = async () => {
          try {
            const gen = generateBoggleBoard(fullBank, dict, { size: selectedSize });
            const letters = gen.grid.flat().join("");
            await startNewCoopBoggleRoom(groupId, {
              letters,
              totalWords: gen.totalWords,
              modeSeconds: Number(selectedModeSec) || 0
            }, db);
            window.SoundFX?.playVictory?.();
            window.showToast?.(`🎉 已開啟新的全組 ${selectedSize}×${selectedSize} 合作 Boggle 盤面！`, "success");
          } catch (err) {
            window.showToast?.(err.message || "開盤失敗", "error");
          }
        };
      }
      return;
    }

    // ===== 進行中或已結算的合作盤面 =====
    const isFinished = room.status === "finished";
    const foundMap = room.found || {};
    const foundList = Object.values(foundMap).sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
    const totalFoundCount = foundList.length;
    const teamTotalScore = foundList.reduce((s, f) => s + Number(f.score || 0), 0);
    const totalPct = Math.min(100, Math.round((totalFoundCount / Math.max(1, displayBoard.totalWords)) * 100));

    // 統計個人貢獻
    const contribMap = new Map();
    foundList.forEach((f) => {
      const cur = contribMap.get(f.uid) || { uid: f.uid, name: f.name || f.uid, count: 0, score: 0, longest: "" };
      cur.count++;
      cur.score += Number(f.score || 0);
      if (String(f.word || "").length > cur.longest.length) cur.longest = String(f.word || "");
      contribMap.set(f.uid, cur);
    });
    const contribRanked = [...contribMap.values()].sort((a, b) => (b.score - a.score) || (b.count - a.count));
    const iContributed = Boolean(contribMap.get(myUid)?.count > 0);
    const longestEntry = [...foundList].sort((a, b) => String(b.word || "").length - String(a.word || "").length)[0] || null;

    // 在線人員列表
    const onlineList = Object.values(room.online || {});

    // 各字長進度
    const foundByLen = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
    foundList.forEach((f) => {
      const b = Math.min(7, Math.max(3, String(f.word || "").length));
      foundByLen[b]++;
    });
    const lengthBuckets = [3, 4, 5, 6, 7].filter((len) => displayBoard.byLength[len] > 0);

    // 計算時鐘顯示
    const now = getServerNowMs();
    const hasLimit = Number(room.endAt || 0) > 0;
    const clockStr = isFinished
      ? "已結束"
      : hasLimit
        ? formatClock(Math.max(0, Math.ceil((Number(room.endAt) - now) / 1000)))
        : formatClock(Math.max(0, Math.floor((now - Number(room.createdAt || now)) / 1000)));

    // 依所有在線／有貢獻組員分配不同專屬顏色
    const playerColorMap = buildPlayerColorMap(onlineList, foundList, myUid);
    const getPlayerColor = (uid) => playerColorMap.get(uid) || COOP_PLAYER_COLORS[0];

    // 遊玩中：已找到單字高密度緊湊分組（不同玩家不同顏色、點擊皆可看中文意思、GEPT 單字顯示特別詳解）
    let foundGroupsHtml = "";
    if (!isFinished && foundList.length > 0) {
      const fMap = new Map();
      foundList.forEach((f) => {
        const up = String(f.word || "").toUpperCase();
        const k = up.length >= 7 ? 7 : Math.max(3, up.length);
        if (!fMap.has(k)) fMap.set(k, []);
        fMap.get(k).push(f);
      });
      const fOrder = [7, 6, 5, 4, 3].filter((k) => fMap.has(k));
      foundGroupsHtml = fOrder.map((lenKey) => {
        const list = fMap.get(lenKey);
        const heading = lenKey >= 7 ? "7 字母以上" : `${lenKey} 字母`;
        return `
          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px] font-black text-indigoInk px-0.5 pb-0.5 border-b border-[#E9EFF6]">
              <span>${heading}（${list.length}）</span>
              <span class="font-mono text-jade">+${calcBoggleWordScore("A".repeat(lenKey))}分</span>
            </div>
            <div class="flex flex-wrap gap-1.5 pt-0.5">
              ${list.map((f) => {
                const up = String(f.word || "").toUpperCase();
                const entry = displayBoard.entries.get(up) || { display: up.toLowerCase(), item: null, baseWord: "" };
                const isGept = Boolean(entry.item);
                const extItem = !isGept ? lookupExternalWordSync(up) : null;
                const zh = isGept ? getWordZh(entry.item) : (extItem?.zh || "");
                const isMine = f.uid === myUid;
                const finderLbl = isMine ? "我" : (f.name || "隊友");
                const pColor = getPlayerColor(f.uid);
                const detailId = isGept ? entry.item._idKey : (extItem?._idKey || makeExternalIdKey(entry.display));
                const detailWord = entry.baseWord || entry.display;
                const tipText = isGept
                  ? `${zh ? `${zh} · ` : ""}由 ${finderLbl} 找到 · ⭐GEPT 重點字（點擊看特別詳解）`
                  : `${zh ? `${zh} · ` : ""}由 ${finderLbl} 找到 (+${f.score}分) · 點擊看中文`;
                return `
                  <button
                    type="button"
                    data-word-detail-id="${escapeHtml(detailId)}"
                    data-word-detail-word="${escapeHtml(detailWord)}"
                    data-cbg-tip="${escapeHtml(tipText)}"
                    class="cbg-tip-target inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-black text-xs sm:text-sm hover:border-indigoInk shadow-xs transition cursor-pointer ${pColor.card}"
                  >
                    ${isGept ? `<span class="text-[10px] leading-none" title="GEPT 初級重點字">⭐</span>` : ""}
                    <span>${escapeHtml(entry.display)}</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>
        `;
      }).join("");
    }

    // 結算後：全盤寶藏緊湊分組
    let reviewGroupsHtml = "";
    if (isFinished) {
      const allSorted = [...displayBoard.solutionsMap.keys()].sort((a, b) => (b.length - a.length) || a.localeCompare(b));
      const filtered = allSorted.filter((w) => {
        if (reviewFilter === "found") return Boolean(foundMap[w]);
        if (reviewFilter === "missed") return !foundMap[w];
        return true;
      });
      const gMap = new Map();
      filtered.forEach((w) => {
        const k = w.length >= 7 ? 7 : w.length;
        if (!gMap.has(k)) gMap.set(k, []);
        gMap.get(k).push(w);
      });
      const order = [7, 6, 5, 4, 3].filter((k) => gMap.has(k));
      reviewGroupsHtml = order.length === 0
        ? `<div class="py-6 text-center text-xs text-mutedText font-bold">此分類下沒有單字。</div>`
        : order.map((lenKey) => {
          const list = gMap.get(lenKey);
          const heading = lenKey >= 7 ? "7 字母以上 (+10分)" : `${lenKey} 字母 (+${calcBoggleWordScore("A".repeat(lenKey))}分)`;
          return `
            <div class="space-y-1">
              <div class="text-[11px] font-black text-indigoInk flex items-center justify-between px-0.5 pb-0.5 border-b border-emerald-200/70">
                <span>${heading}</span>
                <span class="font-mono text-mutedText">${list.length} 字</span>
              </div>
              <div class="flex flex-wrap gap-1.5 pt-0.5">
                ${list.map((up) => {
                  const foundRec = foundMap[up];
                  const isFound = Boolean(foundRec);
                  const isPicked = reviewActiveWord === up;
                  const entry = displayBoard.entries.get(up) || { display: up.toLowerCase(), item: null, baseWord: "" };
                  const isGept = Boolean(entry.item);
                  const extItem = !isGept ? lookupExternalWordSync(up) : null;
                  const zh = isGept ? getWordZh(entry.item) : (extItem?.zh || "");
                  const whoTxt = isFound ? `由 ${foundRec.uid === myUid ? "我" : foundRec.name} 找到` : "未找到";
                  const pColor = isFound ? getPlayerColor(foundRec.uid) : null;
                  const detailId = isGept ? entry.item._idKey : (extItem?._idKey || makeExternalIdKey(entry.display));
                  const detailWord = entry.baseWord || entry.display;
                  const tipText = `${zh ? `${zh} · ` : ""}${whoTxt}${isGept ? " · ⭐GEPT詳解" : ""}`;
                  return `
                    <div data-cbg-tip="${escapeHtml(tipText)}" class="cbg-tip-target inline-flex items-center gap-1 px-2 py-1 rounded-lg border transition ${
                      isPicked
                        ? "bg-amber-50 border-amber-400 ring-2 ring-amber-300/60"
                        : isFound && pColor
                          ? pColor.card
                          : "bg-white border-[#D8E0EB]"
                    }">
                      <button type="button" data-cbg-review="${escapeHtml(up)}" class="cbg-review-btn cursor-pointer inline-flex items-center gap-1">
                        ${isFound ? `<i class="fa-solid fa-check text-[9px] text-jade"></i>` : ""}
                        ${isGept ? `<span class="text-[10px] leading-none">⭐</span>` : ""}
                        <span class="font-black text-xs sm:text-sm text-indigoInk hover:text-cinnabar">${escapeHtml(entry.display)}</span>
                      </button>
                      <button type="button" data-word-detail-id="${escapeHtml(detailId)}" data-word-detail-word="${escapeHtml(detailWord)}" title="${isGept ? "查看 GEPT 特別詳解" : "查看中英對照"}" class="w-4 h-4 rounded bg-white/80 hover:bg-indigoInk text-indigoInk hover:text-white flex items-center justify-center text-[9px] shrink-0 cursor-pointer transition border border-black/10">
                        <i class="fa-solid fa-book-open"></i>
                      </button>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          `;
        }).join("");
    }

    preserveScroll(() => {
      slotEl.innerHTML = `
      <div class="academy-card p-4 sm:p-5 space-y-4">
        <!-- 1. 頂部狀態與老師管理列 -->
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
          <div class="flex flex-wrap items-center gap-2">
            ${renderConnBadge()}
            <span id="cbg-clock-pill" class="px-3 py-1 rounded-full border text-xs font-mono font-black bg-paperDark border-[#CFD9E7] text-indigoInk">
              <i class="fa-regular fa-clock mr-1"></i><span id="cbg-clock-text">${clockStr}</span>
            </span>
            <span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-950 text-xs font-black">
              <i class="fa-solid fa-star text-amber-600 mr-1"></i>團隊 ${teamTotalScore} 分
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            ${canManage ? `
              <select id="cbg-new-size" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
                ${BOGGLE_SIZES.map((s) => `<option value="${s.size}" ${s.size === selectedSize ? "selected" : ""}>${s.label}</option>`).join("")}
              </select>
              <select id="cbg-new-mode" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
                ${COOP_TIME_MODES.map((m) => `<option value="${m.key}" ${m.key === selectedModeSec ? "selected" : ""}>${m.label}</option>`).join("")}
              </select>
              <button type="button" id="cbg-new-room" ${connState === "reconnecting" ? "disabled" : ""} class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black cursor-pointer disabled:opacity-40">
                <i class="fa-solid fa-shuffle mr-1"></i>開新合作盤
              </button>
              ${!isFinished ? `
                <button type="button" id="cbg-finish-room" ${connState === "reconnecting" ? "disabled" : ""} class="px-3 py-1.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black cursor-pointer disabled:opacity-40">
                  <i class="fa-solid fa-flag-checkered mr-1"></i>結束結算
                </button>
              ` : ""}
            ` : `
              <span class="px-2.5 py-1 rounded-xl bg-paper border border-[#D8E0EB] text-[11px] font-bold text-mutedText">
                <i class="fa-solid fa-chalkboard-user mr-1"></i>盤面由老師／管理人開啟與更換
              </span>
            `}
          </div>
        </div>

        <!-- 2. 在線合作夥伴列 -->
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-paper border border-[#D8E0EB] text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-black text-jade shrink-0"><i class="fa-solid fa-circle text-[7px] mr-1"></i>在線合作中（${Math.max(1, onlineList.length)} 人）：</span>
            ${onlineList.length === 0 ? `<span class="text-mutedText font-bold">我（等待隊友加入）</span>` : onlineList.map((u) => {
              const c = contribMap.get(u.uid);
              const pColor = getPlayerColor(u.uid);
              return `
                <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-bold text-indigoInk ${pColor.badge}">
                  <span class="w-2 h-2 rounded-full shrink-0 ${pColor.dot}"></span>
                  <img src="${escapeHtml(normalizeCardImg(u.avatarUrl) || DEFAULT_AVATAR)}" onerror="this.src='${DEFAULT_AVATAR}'" class="w-4 h-4 rounded-full object-cover" />
                  <span>${escapeHtml(u.uid === myUid ? `${u.name}（我）` : u.name)}</span>
                  ${c ? `<span class="text-[10px] font-mono font-black text-jade">${c.count}字</span>` : ""}
                </span>
              `;
            }).join("")}
          </div>
          <span class="text-[11px] font-bold text-mutedText">同一個字全組只算 1 次</span>
        </div>

        <!-- 3. 主互動區：左 4×4 棋盤 ＋ 右圓環進度＆高密度單字牆 -->
        <div class="grid grid-cols-1 lg:grid-cols-[minmax(300px,380px)_1fr] gap-5 items-start">
          <!-- 左側：4×4 棋盤 -->
          <div class="space-y-3 w-full max-w-[380px] mx-auto lg:mx-0">
            ${!isFinished ? `
              <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-paper border-2 border-[#CFD9E7]">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <span id="cbg-current-word" class="font-mono text-lg font-bold text-slate-300">—</span>
                  <span id="cbg-current-pts" class="hidden px-2 py-0.5 rounded-full bg-emerald-100 text-jade text-[11px] font-black shrink-0"></span>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" id="cbg-clear-btn" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-mutedText cursor-pointer">清除</button>
                  <button type="button" id="cbg-submit-btn" class="px-3.5 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black shadow-xs cursor-pointer">送出</button>
                </div>
              </div>
            ` : `
              <div class="px-3.5 py-2.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs font-black text-indigoInk text-center">
                ${reviewActiveWord
                  ? `<i class="fa-solid fa-route text-cinnabar mr-1"></i>目前顯示「<strong>${escapeHtml(displayBoard.entries.get(reviewActiveWord)?.display || reviewActiveWord.toLowerCase())}</strong>」的連線路徑`
                  : `<i class="fa-solid fa-hand-pointer text-gilded mr-1"></i>點擊右側任一單字，這裡會亮出連線路徑！`}
              </div>
            `}

            <div id="cbg-board-wrap" class="relative p-3 sm:p-3.5 rounded-3xl bg-paperDark border-2 border-[#CFD9E7] shadow-inner select-none touch-none ${displayBoard.size === 3 ? "max-w-[320px] mx-auto" : ""}">
              <div class="relative aspect-square">
                <svg viewBox="0 0 ${displayBoard.size * 100} ${displayBoard.size * 100}" class="absolute inset-0 w-full h-full pointer-events-none z-10" aria-hidden="true">
                  <polyline id="cbg-svg-poly" points="" fill="none" stroke="#D49B35" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"></polyline>
                </svg>
                <div class="grid gap-2 sm:gap-2.5 w-full h-full" style="grid-template-columns: repeat(${displayBoard.size}, minmax(0, 1fr));">
                  ${Array.from({ length: displayBoard.size }, (_, r) =>
                    Array.from({ length: displayBoard.size }, (_, c) => `
                      <button type="button" data-cbg-r="${r}" data-cbg-c="${c}" class="relative z-20 aspect-square rounded-2xl border-2 border-b-4 bg-white border-[#CFD9E7] border-b-[#B5C4D8] font-serif ${displayBoard.size === 3 ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl"} font-black text-indigoInk flex items-center justify-center select-none cursor-pointer">
                        <span class="cbg-step-num hidden absolute top-1 left-1.5 text-[10px] font-sans font-black leading-none opacity-85"></span>
                        <span>${escapeHtml(displayBoard.grid[r][c])}</span>
                      </button>
                    `).join("")
                  ).join("")}
                </div>
              </div>
            </div>

            ${!isFinished ? `
              <div id="cbg-status-banner" class="px-3.5 py-2 rounded-xl border text-xs font-black text-center bg-paper border-[#D8E0EB] text-mutedText">
                ${escapeHtml(statusBanner.text)}
              </div>
              <div class="flex justify-center">
                <button type="button" id="cbg-rotate-btn" class="px-4 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-black text-indigoInk cursor-pointer">
                  <i class="fa-solid fa-rotate-right mr-1 text-indigoLight"></i>旋轉自己的視角 90°（不影響隊友）
                </button>
              </div>
            ` : ""}
          </div>

          <!-- 右側：圓環進度圈 ＋ 里程碑寶箱 ＋ 單字牆／MVP 結算 -->
          <div class="min-w-0 space-y-3.5">
            <!-- 圓環進度圈 ＋ 團隊里程碑寶箱 -->
            <div class="p-3.5 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-black text-indigoInk">
                <span><i class="fa-solid fa-gem text-gilded mr-1"></i>全組寶藏進度</span>
                <span class="font-mono text-jade">已合作找到 ${totalFoundCount} / ${displayBoard.totalWords} 字（${totalPct}%）</span>
              </div>

              <div class="flex flex-wrap items-center justify-around gap-2">
                ${lengthBuckets.map((len) => {
                  const centerLbl = len >= 7 ? "7+" : `${len}`;
                  const cur = foundByLen[len] || 0;
                  const tot = displayBoard.byLength[len] || 0;
                  const pct = tot > 0 ? Math.min(100, Math.round((cur / tot) * 100)) : 0;
                  const done = cur >= tot && tot > 0;
                  const radius = 21;
                  const circ = 2 * Math.PI * radius;
                  const dashOffset = circ * (1 - pct / 100);
                  const strokeColor = done ? "#2E6F5E" : (len >= 5 ? "#D49B35" : "#1B365D");
                  const tipText = `${len >= 7 ? "7 字母以上" : `${len} 字母`}：全組已找到 ${cur} / ${tot} 字（${pct}%）`;
                  return `
                    <div data-cbg-tip="${escapeHtml(tipText)}" class="cbg-tip-target flex flex-col items-center gap-1 select-none">
                      <div class="relative w-13 h-13 sm:w-14 sm:h-14 flex items-center justify-center">
                        <svg viewBox="0 0 52 52" class="w-full h-full -rotate-90" aria-hidden="true">
                          <circle cx="26" cy="26" r="${radius}" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="4.5"></circle>
                          <circle cx="26" cy="26" r="${radius}" fill="none" stroke="${strokeColor}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}" style="transition: stroke-dashoffset 0.35s ease;"></circle>
                        </svg>
                        <span class="absolute font-mono font-black text-base leading-none ${done ? "text-jade" : "text-indigoInk"}">${centerLbl}</span>
                      </div>
                      <span class="text-[10px] font-mono font-black ${done ? "text-jade" : "text-mutedText"}">${cur}/${tot}</span>
                    </div>
                  `;
                }).join("")}
              </div>

              <!-- 團隊里程碑寶箱 -->
              <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9EFF6] text-[11px]">
                <span class="font-bold text-mutedText">全組進度達標，有參與貢獻即可領：</span>
                <div class="flex flex-wrap gap-1.5">
                  ${COOP_MILESTONES.map((ms) => {
                    const reached = totalPct >= ms.pct;
                    const claimed = Boolean(room.milestoneClaimed?.[String(ms.pct)]?.[myUid]);
                    if (claimed) {
                      return `<span class="px-2.5 py-1 rounded-lg bg-emerald-100 text-jade font-black border border-emerald-300">✅ ${ms.label} 已領</span>`;
                    }
                    if (reached && iContributed) {
                      return `<button type="button" data-claim-ms="${ms.pct}" data-claim-pts="${ms.pts}" class="cbg-claim-ms px-2.5 py-1 rounded-lg bg-cinnabar hover:bg-cinnabarHover text-white font-black shadow-xs cursor-pointer animate-pulse">${ms.icon} 領 ${ms.label} (+${ms.pts}pts)</button>`;
                    }
                    return `<span class="px-2.5 py-1 rounded-lg bg-white border border-[#CFD9E7] text-mutedText font-bold">${ms.icon} ${ms.label} (+${ms.pts}pts)</span>`;
                  }).join("")}
                </div>
              </div>
            </div>

            ${!isFinished ? `
              <!-- 遊玩中：全組已找到的高密度緊湊單字牆 -->
              <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-black text-indigoInk pb-2 border-b border-[#E9EFF6]">
                  <span><i class="fa-solid fa-list-check text-jade mr-1"></i>全組已找到（${totalFoundCount}）</span>
                  <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold text-mutedText">
                    ${[...contribMap.entries()].slice(0, 6).map(([cUid, cInfo]) => {
                      const pColor = getPlayerColor(cUid);
                      const label = cUid === myUid ? "我" : (cInfo.name || "隊友");
                      return `<span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full ${pColor.dot}"></span>${escapeHtml(label)}</span>`;
                    }).join("")}
                    <span>· ⭐GEPT特別詳解 · 點字看中文</span>
                  </div>
                </div>
                ${foundList.length === 0 ? `
                  <div class="py-8 text-center text-xs text-mutedText font-bold">
                    還沒人搶頭香！快在左側 ${displayBoard.size}×${displayBoard.size} 盤面上滑動或打字搶下第一個單字！
                  </div>
                ` : `
                  <div class="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                    ${foundGroupsHtml}
                  </div>
                `}
              </div>
            ` : `
              <!-- 結算後：MVP 貢獻榜 ＋ 全盤寶藏揭曉 -->
              <div class="p-4 rounded-2xl bg-amber-50/75 border border-amber-300 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 class="font-serif font-black text-base text-indigoInk"><i class="fa-solid fa-trophy text-gilded mr-1.5"></i>本盤團隊貢獻 MVP 榜</h3>
                  ${longestEntry ? `<span class="px-2.5 py-0.5 rounded-full bg-white border border-amber-300 text-[11px] font-black text-indigoInk">🏆 最長單字王：${escapeHtml(longestEntry.word.toLowerCase())}（${escapeHtml(longestEntry.name)}）</span>` : ""}
                </div>
                ${contribRanked.length === 0 ? `<div class="text-xs text-mutedText">本盤尚無作答紀錄。</div>` : `
                  <div class="flex flex-wrap gap-2">
                    ${contribRanked.map((c, idx) => `
                      <span class="px-3 py-1.5 rounded-xl bg-white border border-amber-200 text-xs font-black text-indigoInk">
                        ${idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`} ${escapeHtml(c.uid === myUid ? `${c.name}（我）` : c.name)}：<strong class="text-cinnabar">${c.score}分</strong>（${c.count}字）
                      </span>
                    `).join("")}
                  </div>
                `}
              </div>

              <div class="p-4 rounded-2xl bg-emerald-50/60 border-2 border-emerald-300 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-serif font-black text-base text-indigoInk">全盤寶藏揭曉</span>
                  <div class="flex flex-wrap gap-1 text-xs">
                    ${[
                      { k: "all", l: `全部 (${displayBoard.totalWords})` },
                      { k: "found", l: `全組找到 (${totalFoundCount})` },
                      { k: "missed", l: `錯過 (${Math.max(0, displayBoard.totalWords - totalFoundCount)})` }
                    ].map((t) => `
                      <button type="button" data-cbg-filter="${t.k}" class="px-2.5 py-1 rounded-lg font-black border cursor-pointer ${
                        reviewFilter === t.k ? "bg-indigoInk text-white border-indigoInk" : "bg-white text-indigoInk border-[#CFD9E7]"
                      }">${t.l}</button>
                    `).join("")}
                  </div>
                </div>
                <div class="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  ${reviewGroupsHtml}
                </div>
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    // 綁定管理人／老師開新盤與結束按鈕
    const newSizeSel = slotEl.querySelector("#cbg-new-size");
    if (newSizeSel) newSizeSel.onchange = () => { selectedSize = Number(newSizeSel.value) === 3 ? 3 : 4; };
    const newModeSel = slotEl.querySelector("#cbg-new-mode");
    if (newModeSel) newModeSel.onchange = () => { selectedModeSec = newModeSel.value; };

    const newRoomBtn = slotEl.querySelector("#cbg-new-room");
    if (newRoomBtn) {
      newRoomBtn.onclick = async () => {
        try {
          const gen = generateBoggleBoard(fullBank, dict, { size: selectedSize });
          await startNewCoopBoggleRoom(groupId, {
            letters: gen.grid.flat().join(""),
            totalWords: gen.totalWords,
            modeSeconds: Number(selectedModeSec) || 0
          }, db);
          window.SoundFX?.playVictory?.();
          window.showToast?.(`🎲 已為全組開啟全新 ${selectedSize}×${selectedSize} 合作盤面！`, "success");
        } catch (err) {
          window.showToast?.(err.message || "開新盤失敗", "error");
        }
      };
    }

    const finBtn = slotEl.querySelector("#cbg-finish-room");
    if (finBtn) {
      finBtn.onclick = async () => {
        try {
          await finishCoopBoggleRoom(groupId, { forceByTimeoutOrClear: false }, db);
          window.SoundFX?.playVictory?.();
          window.showToast?.("🏁 本盤合作 Boggle 已結算，揭曉全盤寶藏！", "success");
        } catch (err) {
          window.showToast?.(err.message || "結束失敗", "error");
        }
      };
    }

    // 領取團隊里程碑寶箱
    slotEl.querySelectorAll(".cbg-claim-ms").forEach((btn) => {
      btn.onclick = async () => {
        try {
          const pct = Number(btn.getAttribute("data-claim-ms"));
          const pts = Number(btn.getAttribute("data-claim-pts"));
          await claimCoopMilestoneReward(groupId, pct, pts, db);
          window.SoundFX?.playVictory?.();
          window.showToast?.(`🎁 領取團隊 ${pct}% 寶箱成功！獲得 +${pts} pts！`, "success");
        } catch (err) {
          window.showToast?.(err.message || "領取失敗", "warn");
        }
      };
    });

    // 4×4 盤面互動
    const boardWrap = slotEl.querySelector("#cbg-board-wrap");
    if (boardWrap && !isFinished) {
      boardWrap.querySelectorAll("[data-cbg-r]").forEach((tile) => {
        tile.onpointerdown = (e) => {
          e.preventDefault();
          pointerActive = true;
          pointerDownCell = { r: Number(tile.getAttribute("data-cbg-r")), c: Number(tile.getAttribute("data-cbg-c")) };
          dragDidMove = false;
        };
      });

      boardWrap.onpointermove = (e) => {
        if (!pointerActive || !pointerDownCell) return;
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-cbg-r]");
        if (!hit || !boardWrap.contains(hit)) return;
        const r = Number(hit.getAttribute("data-cbg-r"));
        const c = Number(hit.getAttribute("data-cbg-c"));

        const rect = hit.getBoundingClientRect();
        if (Math.abs(e.clientX - (rect.left + rect.width / 2)) > rect.width * 0.42 ||
            Math.abs(e.clientY - (rect.top + rect.height / 2)) > rect.height * 0.42) return;

        if (!dragDidMove) {
          if (r === pointerDownCell.r && c === pointerDownCell.c) return;
          if (!areCellsAdjacent(pointerDownCell, { r, c })) return;
          dragDidMove = true;
          typedBuffer = "";
          selectedPath = [pointerDownCell, { r, c }];
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
          return;
        }

        const len = selectedPath.length;
        if (len === 0) return;
        const last = selectedPath[len - 1];
        if (last.r === r && last.c === c) return;
        if (len >= 2 && selectedPath[len - 2].r === r && selectedPath[len - 2].c === c) {
          selectedPath.pop();
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
          return;
        }
        if (!selectedPath.some((p) => p.r === r && p.c === c) && areCellsAdjacent(last, { r, c })) {
          selectedPath.push({ r, c });
          window.SoundFX?.playTap?.();
          updateInteractiveBoardDOM();
        }
      };
    }

    const clearBtn = slotEl.querySelector("#cbg-clear-btn");
    if (clearBtn) clearBtn.onclick = () => { selectedPath = []; typedBuffer = ""; updateInteractiveBoardDOM(); };
    const subBtn = slotEl.querySelector("#cbg-submit-btn");
    if (subBtn) subBtn.onclick = () => submitCurrentWord();
    const rotBtn = slotEl.querySelector("#cbg-rotate-btn");
    if (rotBtn) {
      rotBtn.onclick = () => {
        localRotations = (localRotations + 1) % 4;
        rebuildDisplayBoard();
        selectedPath = [];
        typedBuffer = "";
        window.SoundFX?.playTap?.();
        render();
      };
    }

    // 結算篩選與路徑高亮
    slotEl.querySelectorAll("[data-cbg-filter]").forEach((btn) => {
      btn.onclick = () => { reviewFilter = btn.getAttribute("data-cbg-filter") || "all"; render(); };
    });
    slotEl.querySelectorAll(".cbg-review-btn").forEach((btn) => {
      btn.onclick = () => {
        const up = btn.getAttribute("data-cbg-review") || "";
        reviewActiveWord = up;
        reviewPath = displayBoard.solutionsMap.get(up) || [];
        window.SoundFX?.playTap?.();
        render();
      };
    });

    // 浮動中文與找到者提示
    removeHoverTooltip();
    slotEl.querySelectorAll(".cbg-tip-target").forEach((el) => {
      el.onmouseenter = () => showHoverTooltip(el, el.getAttribute("data-cbg-tip"));
      el.onmouseleave = removeHoverTooltip;
      el.addEventListener("click", () => {
        if (el.hasAttribute("data-word-detail-id")) removeHoverTooltip();
      });
    });

    updateInteractiveBoardDOM();
    });
  };

  // 啟動初始化
  window.addEventListener("pointerup", handlePointerUp);
  window.addEventListener("pointercancel", handlePointerUp);
  document.addEventListener("keydown", handleKeydown);

  render();

  (async () => {
    const [loadedDict] = await Promise.all([getDict(fullBank), loadExternalDict()]);
    dict = loadedDict;
    if (unmounted) return;

    unsubRoom = subscribeCoopBoggleRoom(
      groupId,
      (nextRoom) => {
        if (unmounted) return;
        const nextSig = buildRoomSig(nextRoom);
        // 偵測隊友剛挖出的新字，即時播報在狀態橫幅
        if (nextRoom?.lastEvent?.type === "word" && nextRoom.lastEvent.at > lastNotifiedEventAt) {
          lastNotifiedEventAt = nextRoom.lastEvent.at;
          if (nextRoom.lastEvent.actorUid !== myUid) {
            statusBanner = {
              text: `📣 ${nextRoom.lastEvent.actorName || "隊友"} 剛剛找到 ${String(nextRoom.lastEvent.word || "").toLowerCase()}（+${nextRoom.lastEvent.score}分）！`,
              tone: "teammate"
            };
          }
        }
        room = nextRoom;
        if (nextSig === lastRoomSig && slotEl.children.length > 0 && displayBoard) {
          return;
        }
        lastRoomSig = nextSig;
        if (pointerActive) {
          pendingRenderAfterDrag = true;
        } else {
          render();
        }
      },
      (st) => {
        if (unmounted || connState === st) return;
        connState = st;
        if (!pointerActive) render();
      },
      db
    );

    leavePresence = enterCoopBogglePresence(groupId, db);
    startClockTicker();
  })();

  return () => {
    unmounted = true;
    removeHoverTooltip();
    if (clockInterval) { clearInterval(clockInterval); clockInterval = null; }
    if (typeof unsubRoom === "function") { unsubRoom(); unsubRoom = null; }
    if (typeof leavePresence === "function") { leavePresence(); leavePresence = null; }
    window.removeEventListener("pointerup", handlePointerUp);
    window.removeEventListener("pointercancel", handlePointerUp);
    document.removeEventListener("keydown", handleKeydown);
  };
}

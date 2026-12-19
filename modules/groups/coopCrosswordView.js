// modules/groups/coopCrosswordView.js?v=20261210q
// GEPT Oxford Club — 共學小組「合作 Crossword（縱橫填字）」多人同時解題互動舞台
// 核心設計（免輪流、零衝突、高助攻感）：
// 1. 全組各自挑題於本機輸入草稿，互不干擾也不覆寫彼此字母
// 2. 任一人將某條單字「整字答對」即透過 transaction 原子鎖定，全組盤面立刻填上該字，
//    並將交叉格字母自動解鎖為綠色提示助攻所有隊友！
// 3. 支援實體鍵盤直打（Enter 送出／Backspace 退格）與觸控快捷鍵盤，手機／平板／電腦都順手
// 4. 僅老師／管理人可開新盤與結算；完整在線列、連線燈、模擬隊友解題、MVP 貢獻榜與通關獎勵

import { escapeHtml, renderSpeakBtnHtml } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import { generateCrosswordPuzzle } from "../../assets/js/crosswordEngine.js?v=20261212a";
import {
  COOP_CW_REWARDS,
  subscribeCoopGameRoom,
  enterCoopGamePresence,
  startNewCoopCrosswordRoom,
  claimCoopCrosswordWord,
  endCoopCrosswordRoom,
  claimCoopClearReward,
  buildCoopContributorRank
} from "../../assets/js/groupCoopGamesStore.js?v=20261219a";

function buildBoardMatrix(room) {
  const size = Number(room?.size || 11);
  const words = Array.isArray(room?.words) ? room.words : Object.values(room?.words || {});
  const givenSet = new Set(Array.isArray(room?.givenKeys) ? room.givenKeys : Object.values(room?.givenKeys || {}));
  const solvedMap = room?.solved || {};

  const grid = Array.from({ length: size }, () => Array(size).fill(null));
  words.forEach((w) => {
    const solvedRec = solvedMap[`c_${w.id}`] || null;
    for (let i = 0; i < w.upper.length; i++) {
      const r = w.dir === "H" ? w.r : w.r + i;
      const c = w.dir === "H" ? w.c + i : w.c;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      if (!grid[r][c]) {
        grid[r][c] = {
          r,
          c,
          ch: w.upper[i],
          acrossId: null,
          downId: null,
          clueNum: 0,
          lockedByGive: givenSet.has(`${r},${c}`),
          lockedBySolve: false,
          solverName: ""
        };
      }
      const cell = grid[r][c];
      if (w.dir === "H") cell.acrossId = w.id;
      else cell.downId = w.id;
      if (i === 0 && w.clueNum) cell.clueNum = w.clueNum;
      if (solvedRec) {
        cell.lockedBySolve = true;
        if (!cell.solverName) cell.solverName = solvedRec.name || "隊友";
      }
    }
  });

  return { size, words, grid, solvedMap };
}

function getClueCells(grid, clue) {
  if (!clue) return [];
  const out = [];
  for (let i = 0; i < clue.upper.length; i++) {
    const r = clue.dir === "H" ? clue.r : clue.r + i;
    const c = clue.dir === "H" ? clue.c + i : clue.c;
    const cell = grid[r]?.[c];
    if (cell) out.push({ idx: i, r, c, cell });
  }
  return out;
}

/**
 * 掛載「合作 Crossword」至指定容器
 * @returns {() => void} unmount cleanup
 */
export function mountCoopCrosswordView(container, {
  groupId,
  canManage = false,
  uid = "50TEST",
  membersMap = {},
  wordBank = [],
  db = null
} = {}) {
  if (!container || !groupId) return () => {};

  let destroyed = false;
  let room = null;
  let lastRoomSig = "";
  let connState = "online";
  let selectedPreset = "medium";
  let selectedWordId = null;
  let activeSlotIdx = 0; // 目前聚焦於選中單字的第幾格
  let drafts = {}; // { [wordId]: { [idx]: "A" } } 本機未送出草稿
  let feedbackMsg = "";
  let feedbackTone = "info";
  let lastNotifiedEventAt = 0;
  let isStarting = false;

  const setFeedback = (msg, tone = "info") => {
    feedbackMsg = msg;
    feedbackTone = tone;
    const el = container.querySelector("#ccw-feedback");
    if (!el) return;
    if (!msg) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    const cls = tone === "success"
      ? "bg-emerald-50 border-emerald-300 text-emerald-900"
      : tone === "warn"
        ? "bg-amber-50 border-amber-300 text-amber-950"
        : tone === "error"
          ? "bg-rose-50 border-rose-300 text-cinnabar"
          : "bg-indigo-50 border-indigo-200 text-indigoInk";
    el.className = `px-3.5 py-2 rounded-xl border text-xs font-black text-center ${cls}`;
    el.textContent = msg;
  };

  const findNextEditableIdx = (clueCells, fromIdx = 0) => {
    for (let i = fromIdx; i < clueCells.length; i++) {
      if (!clueCells[i].cell.lockedByGive && !clueCells[i].cell.lockedBySolve) return i;
    }
    for (let i = 0; i < fromIdx; i++) {
      if (!clueCells[i].cell.lockedByGive && !clueCells[i].cell.lockedBySolve) return i;
    }
    return 0;
  };

  const findPrevEditableIdx = (clueCells, fromIdx) => {
    for (let i = fromIdx - 1; i >= 0; i--) {
      if (!clueCells[i].cell.lockedByGive && !clueCells[i].cell.lockedBySolve) return i;
    }
    return fromIdx;
  };

  const ensureSelectedClue = () => {
    if (!room) {
      selectedWordId = null;
      return;
    }
    const { words, grid, solvedMap } = buildBoardMatrix(room);
    const cur = words.find((w) => w.id === selectedWordId);
    if (!cur || (room.status === "playing" && solvedMap[`c_${cur.id}`])) {
      const nextUnsolved = words.find((w) => !solvedMap[`c_${w.id}`]) || words[0] || null;
      selectedWordId = nextUnsolved ? nextUnsolved.id : null;
      if (nextUnsolved) {
        const cells = getClueCells(grid, nextUnsolved);
        activeSlotIdx = findNextEditableIdx(cells, 0);
      }
    }
  };

  const getComposedWord = (clue, grid) => {
    const clueCells = getClueCells(grid, clue);
    const myDraft = drafts[clue.id] || {};
    return clueCells.map(({ idx, cell }) => {
      if (cell.lockedByGive || cell.lockedBySolve) return cell.ch;
      return String(myDraft[idx] || "").toUpperCase();
    }).join("");
  };

  const submitCurrentWord = async () => {
    if (!room || room.status !== "playing" || selectedWordId === null) return;
    const { words, grid, solvedMap } = buildBoardMatrix(room);
    const clue = words.find((w) => w.id === selectedWordId);
    if (!clue) return;
    if (solvedMap[`c_${clue.id}`]) {
      setFeedback(`這題已經被 ${solvedMap[`c_${clue.id}`].name || "隊友"} 解開囉！`, "warn");
      return;
    }

    const composed = getComposedWord(clue, grid);
    if (composed.length < clue.upper.length) {
      window.SoundFX?.playWrong?.();
      setFeedback(`請先把「${clue.dir === "H" ? "橫" : "直"} ${clue.clueNum}」全部 ${clue.upper.length} 個字母填滿再送出喔！`, "warn");
      return;
    }

    if (composed !== clue.upper) {
      window.SoundFX?.playWrong?.();
      setFeedback(`「${composed}」還差一點喔！請檢查拼字（綠色格子為隊友已解開的正確交叉字母）`, "error");
      return;
    }

    const res = await claimCoopCrosswordWord(groupId, clue, db);
    if (res.ok) {
      delete drafts[clue.id];
      window.SoundFX?.playCoin?.();
      const label = `${clue.dir === "H" ? "橫" : "直"} ${clue.clueNum}`;
      if (res.cleared) {
        setFeedback(`🎉 完美收官！你解開最後一題「${label}：${clue.upper}」，全組通關成功！`, "success");
      } else {
        setFeedback(`✨ 太棒了！你解開「${label}：${clue.upper}」，交叉字母已同步助攻全組！`, "success");
      }
    } else if (res.reason === "DUPLICATE") {
      delete drafts[clue.id];
      setFeedback(`⚡ 這題剛剛被 ${res.finderName} 搶先一步解開囉！快去挑下一題～`, "warn");
    }
  };

  const buildRoomSig = (r) => {
    if (!r) return "null";
    const onlineSig = Object.values(r.online || {})
      .map((u) => `${u?.uid || ""}:${u?.name || ""}:${u?.avatarUrl || ""}`)
      .sort()
      .join("|");
    return JSON.stringify({
      id: r.id || "",
      status: r.status || "",
      solved: r.solved || null,
      rewardClaimedBy: r.rewardClaimedBy || null,
      lastEvent: r.lastEvent || null,
      onlineSig
    });
  };

  const preserveScroll = (fn) => {
    const hadContent = container.children.length > 0;
    const prevX = window.scrollX || 0;
    const prevY = window.scrollY || 0;
    const listScrolls = hadContent
      ? Array.from(container.querySelectorAll(".overflow-y-auto")).map((el) => el.scrollTop)
      : [];
    fn();
    if (hadContent) {
      const lists = container.querySelectorAll(".overflow-y-auto");
      lists.forEach((el, i) => {
        if (typeof listScrolls[i] === "number") el.scrollTop = listScrolls[i];
      });
      if (prevY > 0 || prevX > 0) {
        try {
          window.scrollTo({ left: prevX, top: prevY, behavior: "instant" });
        } catch {
          window.scrollTo(prevX, prevY);
        }
        requestAnimationFrame(() => {
          if (destroyed) return;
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

  const updateDraftDOM = () => {
    if (!room || room.status !== "playing" || selectedWordId === null) {
      render();
      return;
    }
    const { words, grid, solvedMap } = buildBoardMatrix(room);
    const clue = words.find((w) => w.id === selectedWordId);
    if (!clue || solvedMap[`c_${clue.id}`]) {
      render();
      return;
    }
    const clueCells = getClueCells(grid, clue);
    const myDraft = drafts[clue.id] || {};
    const slotBtns = container.querySelectorAll(".ccw-slot-btn");
    if (slotBtns.length !== clueCells.length) {
      render();
      return;
    }

    clueCells.forEach(({ idx, r, c, cell }) => {
      const locked = cell.lockedByGive || cell.lockedBySolve;
      const val = locked ? cell.ch : (myDraft[idx] || "");
      const isAct = idx === activeSlotIdx && !locked;

      const slotBtn = container.querySelector(`.ccw-slot-btn[data-slot-idx="${idx}"]`);
      if (slotBtn) {
        slotBtn.textContent = val;
        if (!locked) {
          slotBtn.classList.remove("bg-rose-50", "border-cinnabar", "ring-2", "ring-cinnabar/30", "bg-white", "border-[#CFD9E7]", "hover:border-indigoInk");
          if (isAct) {
            slotBtn.classList.add("bg-rose-50", "border-cinnabar", "ring-2", "ring-cinnabar/30");
          } else {
            slotBtn.classList.add("bg-white", "border-[#CFD9E7]", "hover:border-indigoInk");
          }
        }
      }

      const cellBtn = container.querySelector(`.ccw-cell[data-r="${r}"][data-c="${c}"]`);
      if (cellBtn) {
        const charSpan = cellBtn.querySelector("span:last-child");
        if (charSpan && !locked) {
          // 若其他重疊草稿有字且目前這格沒有字，也保留顯示邏輯
          let disp = val;
          if (!disp) {
            const altId = clue.dir === "H" ? cell.downId : cell.acrossId;
            if (altId !== null && altId !== undefined && drafts[altId]) {
              const altClue = words.find((w) => w.id === altId);
              if (altClue) {
                const altIdx = altClue.dir === "H" ? c - altClue.c : r - altClue.r;
                if (drafts[altId][altIdx]) disp = drafts[altId][altIdx];
              }
            }
          }
          charSpan.textContent = disp;
        }
        cellBtn.classList.remove("ring-cinnabar", "bg-rose-50", "ring-amber-400");
        if (isAct) {
          cellBtn.classList.add("ring-2", "ring-cinnabar", "bg-rose-50");
        } else {
          cellBtn.classList.add("ring-2", "ring-amber-400");
        }
      }
    });
  };

  const handleLetterInput = (ch) => {
    if (!room || room.status !== "playing" || selectedWordId === null) return;
    const { words, grid, solvedMap } = buildBoardMatrix(room);
    const clue = words.find((w) => w.id === selectedWordId);
    if (!clue || solvedMap[`c_${clue.id}`]) return;

    const clueCells = getClueCells(grid, clue);
    let idx = activeSlotIdx;
    if (!clueCells[idx] || clueCells[idx].cell.lockedByGive || clueCells[idx].cell.lockedBySolve) {
      idx = findNextEditableIdx(clueCells, 0);
    }
    if (!clueCells[idx] || clueCells[idx].cell.lockedByGive || clueCells[idx].cell.lockedBySolve) return;

    drafts[clue.id] = drafts[clue.id] || {};
    drafts[clue.id][idx] = ch.toUpperCase();
    // 自動前進到下一個未鎖定空格
    let nextIdx = idx;
    for (let i = idx + 1; i < clueCells.length; i++) {
      if (!clueCells[i].cell.lockedByGive && !clueCells[i].cell.lockedBySolve) {
        nextIdx = i;
        break;
      }
    }
    activeSlotIdx = nextIdx;
    window.SoundFX?.playTap?.();
    updateDraftDOM();
  };

  const handleBackspace = () => {
    if (!room || room.status !== "playing" || selectedWordId === null) return;
    const { words, grid, solvedMap } = buildBoardMatrix(room);
    const clue = words.find((w) => w.id === selectedWordId);
    if (!clue || solvedMap[`c_${clue.id}`]) return;

    const clueCells = getClueCells(grid, clue);
    const myDraft = drafts[clue.id] || {};
    if (myDraft[activeSlotIdx]) {
      delete myDraft[activeSlotIdx];
    } else {
      const prev = findPrevEditableIdx(clueCells, activeSlotIdx);
      activeSlotIdx = prev;
      delete myDraft[prev];
    }
    drafts[clue.id] = myDraft;
    updateDraftDOM();
  };

  const onKeyDown = (e) => {
    if (destroyed || !room || room.status !== "playing") return;
    const tag = (e.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (/^[a-zA-Z]$/.test(e.key)) {
      e.preventDefault();
      handleLetterInput(e.key);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      handleBackspace();
    } else if (e.key === "Enter") {
      e.preventDefault();
      submitCurrentWord();
    }
  };
  document.addEventListener("keydown", onKeyDown);

  const renderConnBadge = () => {
    if (connState === "reconnecting") {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-black"><span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>斷線重連中</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-jade text-[11px] font-black"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>雲端即時連線</span>`;
  };

  const render = () => {
    if (destroyed) return;
    ensureSelectedClue();

    const onlineList = Object.values(room?.online || {}).filter((u) => u && u.uid);
    const managerBarHtml = canManage ? `
      <div class="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-paper border border-[#CFD9E7]">
        <span class="text-xs font-black text-indigoInk"><i class="fa-solid fa-crown text-gilded mr-1"></i>老師／管理人控制台：</span>
        <select id="ccw-preset-sel" class="bg-white border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 text-xs font-bold text-indigoInk cursor-pointer">
          <option value="easy" ${selectedPreset === "easy" ? "selected" : ""}>9×9 入門盤（+20 pts）</option>
          <option value="medium" ${selectedPreset === "medium" ? "selected" : ""}>11×11 標準盤（+30 pts）</option>
          <option value="hard" ${selectedPreset === "hard" ? "selected" : ""}>13×13 大師盤（+45 pts）</option>
        </select>
        <button type="button" id="ccw-start-btn" ${isStarting ? "disabled" : ""} class="px-3.5 py-1.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white text-xs font-black shadow-sm cursor-pointer btn-storybook disabled:opacity-50">
          <i class="fa-solid fa-table-cells mr-1"></i>${room ? "開一盤新填字" : "開啟合作填字盤"}
        </button>
        ${room?.status === "playing" ? `
          <button type="button" id="ccw-end-btn" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-cinnabar border border-rose-200 text-xs font-black cursor-pointer">
            <i class="fa-solid fa-flag-checkered mr-1"></i>結束並公布答案
          </button>
        ` : ""}
      </div>
    ` : `
      <div class="px-3.5 py-2 rounded-xl bg-paper border border-[#D8E0EB] text-xs font-bold text-mutedText flex items-center gap-2">
        <i class="fa-solid fa-lock text-indigoInk"></i>
        <span>由老師或小組管理人統一開換盤；全組各自挑題同時解題，解出單字自動把交叉字母助攻給大家！</span>
      </div>
    `;

    if (!room) {
      preserveScroll(() => {
        container.innerHTML = `
        <div class="space-y-4">
          <div class="academy-card p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="seal-stamp text-xs px-2.5 py-0.5">合作縱橫填字</span>
                <h3 class="font-serif font-black text-lg text-indigoInk">各自挑題平行解・交叉字母即時助攻</h3>
              </div>
              ${renderConnBadge()}
            </div>
            ${managerBarHtml}
            <div class="p-8 rounded-2xl bg-paper border border-dashed border-[#CFD9E7] text-center space-y-2.5">
              <div class="text-4xl">✏️</div>
              <div class="font-serif font-black text-base text-indigoInk">目前尚未開啟合作 Crossword 盤面</div>
              <p class="text-xs text-mutedText max-w-md mx-auto leading-relaxed">
                ${canManage
                  ? "免輪流！選擇上方盤面大小後點「開啟合作填字盤」，全組就能同時各自挑題解字、用交叉字母互相神助攻！"
                  : "請稍候老師或管理人開盤，開盤後即可直接進盤挑題解字！"}
              </p>
            </div>
          </div>
        </div>
      `;
        bindEvents();
      });
      return;
    }

    const { size, words, grid, solvedMap } = buildBoardMatrix(room);
    const totalWords = words.length;
    const solvedCount = Object.keys(solvedMap).length;
    const pct = totalWords > 0 ? Math.round((solvedCount / totalWords) * 100) : 0;
    const isPlaying = room.status === "playing";
    const isCleared = totalWords > 0 && solvedCount >= totalWords;
    const rankList = buildCoopContributorRank(solvedMap);
    const myClaimed = Boolean(room.rewardClaimed?.[uid]);
    const rewardPts = Number(room.rewardPts || COOP_CW_REWARDS[room.presetKey] || 25);

    const activeClue = words.find((w) => w.id === selectedWordId) || null;
    const activeClueCells = activeClue ? getClueCells(grid, activeClue) : [];
    const activeCellKeySet = new Set(activeClueCells.map((x) => `${x.r},${x.c}`));
    const activeSolvedRec = activeClue ? solvedMap[`c_${activeClue.id}`] : null;
    const acrossWords = words.filter((w) => w.dir === "H").sort((a, b) => a.clueNum - b.clueNum);
    const downWords = words.filter((w) => w.dir === "V").sort((a, b) => a.clueNum - b.clueNum);

    const cellFontCls = size <= 9 ? "text-sm sm:text-base" : size <= 11 ? "text-xs sm:text-sm" : "text-[11px] sm:text-xs";

    // 目前選中單字的本機草稿顯示於棋盤上
    const draftOverlayMap = new Map();
    if (activeClue && !activeSolvedRec && isPlaying) {
      const myDraft = drafts[activeClue.id] || {};
      activeClueCells.forEach(({ idx, r, c, cell }) => {
        if (!cell.lockedByGive && !cell.lockedBySolve && myDraft[idx]) {
          draftOverlayMap.set(`${r},${c}`, myDraft[idx]);
        }
      });
    }

    const renderClueCard = (w) => {
      const rec = solvedMap[`c_${w.id}`];
      const isSel = w.id === selectedWordId;
      const isMine = rec && rec.uid === uid;
      const dirLabel = w.dir === "H" ? "橫" : "直";
      return `
        <div data-select-clue="${w.id}" class="ccw-clue-card p-2.5 rounded-xl border transition cursor-pointer ${
          rec
            ? "bg-emerald-50/75 border-emerald-200"
            : isSel
              ? "bg-amber-50 border-cinnabar ring-2 ring-cinnabar/20 shadow-xs"
              : "bg-paper border-[#D8E0EB] hover:border-indigoInk"
        }">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap min-w-0">
              <span class="px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                rec ? "bg-jade text-white" : isSel ? "bg-cinnabar text-white" : "bg-indigoInk text-white"
              }">${dirLabel} ${w.clueNum}</span>
              <span class="text-[11px] font-mono text-mutedText">(${w.upper.length}字)</span>
              ${rec ? `
                <span class="font-mono font-black text-xs text-emerald-900">${escapeHtml(w.upper)}</span>
                <span class="px-1.5 py-0.5 rounded-full text-[10px] font-black ${isMine ? "bg-amber-100 text-amber-950 border border-amber-300" : "bg-sky-100 text-sky-900 border border-sky-200"}">
                  ✅ ${escapeHtml(rec.name || "隊友")}
                </span>
              ` : !isPlaying ? `
                <span class="font-mono font-black text-xs text-mutedText">${escapeHtml(w.upper)}</span>
              ` : ""}
            </div>
            <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
              ${renderSpeakBtnHtml(w.word, { size: "xs" })}
              ${(rec || !isPlaying) ? renderWordDetailBtnHtml(w.wordId || w.word, { word: w.word, label: "詳解", size: "xs" }) : ""}
            </div>
          </div>
          <div class="text-xs font-bold text-inkText mt-1 leading-snug">
            ${w.pos ? `<span class="font-mono text-[11px] text-mutedText mr-1">${escapeHtml(w.pos)}</span>` : ""}${escapeHtml(w.zh || "")}
          </div>
        </div>
      `;
    };

    const qwertyRows = [
      "QWERTYUIOP".split(""),
      "ASDFGHJKL".split(""),
      "ZXCVBNM".split("")
    ];

    preserveScroll(() => {
      container.innerHTML = `
      <div class="space-y-4">
        <!-- 頂部狀態列 -->
        <div class="academy-card p-4 sm:p-5 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-black ${isPlaying ? "bg-indigo-100 text-indigoInk" : "bg-amber-100 text-amber-950"}">
                ${isPlaying ? "✏️ 團隊平行填字中" : isCleared ? "🏆 全組填字通關！" : "🏁 本盤已結算"}
              </span>
              <span class="text-xs font-black text-indigoInk">${size}×${size} 盤面・共 ${totalWords} 題</span>
              <span class="text-xs font-bold text-mutedText">開盤：${escapeHtml(room.createdByName || "管理人")}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              ${renderConnBadge()}
            </div>
          </div>

          ${managerBarHtml}

          <!-- 在線組員列 -->
          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E9EFF6] text-xs">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-mutedText">線上夥伴（${onlineList.length}）：</span>
              ${onlineList.length === 0 ? `<span class="text-mutedText">等待夥伴上線...</span>` : onlineList.map((u) => `
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-paper border border-[#CFD9E7] font-bold text-indigoInk text-[11px]">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>${escapeHtml(u.name || u.uid)}
                </span>
              `).join("")}
            </div>
            <span class="text-[11px] font-bold text-jade">
              <i class="fa-solid fa-handshake-angle mr-1"></i>免輪流：答對即鎖定整字並助攻交叉格！
            </span>
          </div>

          <!-- 團隊進度條 -->
          <div class="space-y-1">
            <div class="flex items-center justify-between text-xs font-black">
              <span class="text-indigoInk">全組解題進度：<strong class="text-jade font-mono">${solvedCount} / ${totalWords}</strong> 題（${pct}%）</span>
              ${rankList.length > 0 ? `<span class="text-mutedText">領先：${escapeHtml(rankList[0].name)}（${rankList[0].count} 題）</span>` : ""}
            </div>
            <div class="w-full h-2.5 rounded-full bg-paperDark overflow-hidden border border-[#CFD9E7]">
              <div class="h-full bg-gradient-to-r from-indigoInk via-indigoLight to-jade transition-all duration-300" style="width:${pct}%"></div>
            </div>
          </div>

          <div id="ccw-feedback" class="${feedbackMsg ? "" : "hidden"} px-3.5 py-2 rounded-xl border text-xs font-black text-center ${
            feedbackTone === "success" ? "bg-emerald-50 border-emerald-300 text-emerald-900"
              : feedbackTone === "warn" ? "bg-amber-50 border-amber-300 text-amber-950"
                : feedbackTone === "error" ? "bg-rose-50 border-rose-300 text-cinnabar"
                  : "bg-indigo-50 border-indigo-200 text-indigoInk"
          }">${escapeHtml(feedbackMsg)}</div>
        </div>

        <!-- 結算通關獎勵卡 -->
        ${!isPlaying ? `
          <div class="academy-card p-5 border-2 border-emerald-300 bg-gradient-to-br from-emerald-50/70 to-amber-50/40 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 class="font-serif font-black text-lg text-indigoInk">
                  ${isCleared ? "🎉 全組接力完成整張縱橫填字！太厲害了！" : `🏁 本盤已由 ${escapeHtml(room.endedByName || "管理人")} 結束並公布答案`}
                </h4>
                <p class="text-xs text-mutedText mt-0.5">
                  全組共解開 ${solvedCount}/${totalWords} 題${isCleared ? `，每位成員皆可領取團隊通關獎勵 +${rewardPts} pts！` : "。"}
                </p>
              </div>
              ${isCleared ? (
                myClaimed
                  ? `<span class="px-4 py-2 rounded-xl bg-emerald-100 border border-emerald-300 text-jade text-xs font-black">✅ 已領取 +${rewardPts} pts</span>`
                  : `<button type="button" id="ccw-claim-reward-btn" class="px-5 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow cursor-pointer btn-storybook">🎁 領取通關獎勵 +${rewardPts} pts</button>`
              ) : ""}
            </div>
            ${rankList.length > 0 ? `
              <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-200/80">
                <span class="text-xs font-black text-indigoInk">🏆 本盤 MVP 解題榜：</span>
                ${rankList.map((r, idx) => `
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-amber-300 text-xs font-black text-indigoInk">
                    <span>${idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`}</span>
                    <span>${escapeHtml(r.name)}</span>
                    <span class="text-jade font-mono">${r.count} 題</span>
                  </span>
                `).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}

        <!-- 主體：左盤面＋作答條 ｜ 右橫直題目清單 -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div class="lg:col-span-7 space-y-4">
            <!-- 盤面 -->
            <div class="academy-card p-3 sm:p-5 flex flex-col items-center">
              <div class="w-full max-w-[490px] aspect-square rounded-2xl border-2 border-indigoInk/25 bg-[#1B365D]/10 p-1.5 shadow-inner grid gap-1" style="grid-template-columns: repeat(${size}, minmax(0, 1fr)); grid-template-rows: repeat(${size}, minmax(0, 1fr));">
                ${grid.map((row, r) => row.map((cell, c) => {
                  if (!cell) {
                    return `<div class="rounded-md bg-indigoInk/85"></div>`;
                  }
                  const key = `${r},${c}`;
                  const isInActive = activeCellKeySet.has(key);
                  const isFocused = isInActive && activeClueCells[activeSlotIdx]?.r === r && activeClueCells[activeSlotIdx]?.c === c && isPlaying && !activeSolvedRec;
                  let dispChar = "";
                  if (cell.lockedByGive || cell.lockedBySolve || !isPlaying) dispChar = cell.ch;
                  else if (draftOverlayMap.has(key)) dispChar = draftOverlayMap.get(key);

                  let bgCls = "bg-white text-indigoInk border-[#CFD9E7]";
                  if (cell.lockedBySolve) bgCls = "bg-emerald-100 text-emerald-900 border-emerald-400";
                  else if (cell.lockedByGive) bgCls = "bg-amber-50 text-amber-950 border-amber-300";
                  else if (!isPlaying) bgCls = "bg-slate-100 text-slate-600 border-slate-300";

                  if (isFocused) bgCls += " ring-2 ring-cinnabar bg-rose-50";
                  else if (isInActive && isPlaying) bgCls += " ring-2 ring-amber-400";

                  return `
                    <button type="button" data-r="${r}" data-c="${c}" class="ccw-cell relative flex items-center justify-center rounded-md border font-mono font-black ${cellFontCls} transition cursor-pointer ${bgCls}">
                      ${cell.clueNum ? `<span class="absolute top-0.5 left-1 text-[8px] sm:text-[9px] font-sans font-black opacity-75 leading-none">${cell.clueNum}</span>` : ""}
                      <span>${escapeHtml(dispChar)}</span>
                    </button>
                  `;
                }).join("")).join("")}
              </div>
              <div class="flex flex-wrap items-center justify-center gap-3 mt-3 text-[11px] font-bold text-mutedText">
                <span class="inline-flex items-center gap-1"><span class="w-3 h-3 rounded bg-amber-50 border border-amber-300"></span>初始提示</span>
                <span class="inline-flex items-center gap-1"><span class="w-3 h-3 rounded bg-emerald-100 border border-emerald-400"></span>隊友解開（交叉助攻）</span>
                <span class="inline-flex items-center gap-1"><span class="w-3 h-3 rounded bg-white border border-cinnabar"></span>目前作答格</span>
              </div>
            </div>

            <!-- 當前單字作答區（免輪流・本機草稿・整字驗證） -->
            ${isPlaying && activeClue ? `
              <div class="academy-card p-4 sm:p-5 space-y-3.5 border-2 border-indigoInk/20">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="px-2.5 py-0.5 rounded-lg bg-cinnabar text-white text-xs font-black">
                      ${activeClue.dir === "H" ? "橫向" : "直向"} ${activeClue.clueNum}
                    </span>
                    <span class="text-sm font-black text-indigoInk">
                      ${activeClue.pos ? `<span class="font-mono text-xs text-mutedText mr-1">${escapeHtml(activeClue.pos)}</span>` : ""}${escapeHtml(activeClue.zh)}
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    ${renderSpeakBtnHtml(activeClue.word, { size: "xs", label: "聽發音提示" })}
                  </div>
                </div>

                <!-- 字母格輸入條 -->
                <div class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 py-1">
                  ${activeClueCells.map(({ idx, cell }) => {
                    const locked = cell.lockedByGive || cell.lockedBySolve;
                    const val = locked ? cell.ch : (drafts[activeClue.id]?.[idx] || "");
                    const isAct = idx === activeSlotIdx && !locked;
                    const slotCls = cell.lockedBySolve
                      ? "bg-emerald-100 border-emerald-400 text-emerald-900"
                      : cell.lockedByGive
                        ? "bg-amber-50 border-amber-300 text-amber-950"
                        : isAct
                          ? "bg-rose-50 border-cinnabar ring-2 ring-cinnabar/30 text-indigoInk"
                          : "bg-white border-[#CFD9E7] text-indigoInk hover:border-indigoInk";
                    return `
                      <button type="button" data-slot-idx="${idx}" ${locked ? "disabled" : ""} title="${cell.lockedBySolve ? `由 ${escapeHtml(cell.solverName || "隊友")} 解開交叉字助攻！` : ""}" class="ccw-slot-btn w-9 h-10 sm:w-11 sm:h-12 rounded-xl border-2 font-mono font-black text-base sm:text-lg flex items-center justify-center transition ${locked ? "cursor-default" : "cursor-pointer"} ${slotCls}">
                        ${escapeHtml(val)}
                      </button>
                    `;
                  }).join("")}
                </div>

                <!-- 操作鈕 -->
                <div class="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" id="ccw-submit-btn" class="px-5 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm cursor-pointer btn-storybook">
                    <i class="fa-solid fa-check mr-1"></i>送出驗證（Enter）
                  </button>
                  <button type="button" id="ccw-bksp-btn" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-indigoInk text-xs font-black cursor-pointer">
                    <i class="fa-solid fa-delete-left mr-1"></i>退格
                  </button>
                  <button type="button" id="ccw-clear-btn" class="px-3.5 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-mutedText text-xs font-black cursor-pointer">
                    清空草稿
                  </button>
                </div>

                <!-- 觸控快捷字母鍵盤（可直接鍵盤打字或點選） -->
                <div class="space-y-1.5 pt-2 border-t border-[#E9EFF6]">
                  ${qwertyRows.map((row) => `
                    <div class="flex justify-center gap-1">
                      ${row.map((ch) => `
                        <button type="button" data-vk="${ch}" class="ccw-vk-btn w-7 h-8 sm:w-8 sm:h-9 rounded-lg bg-paper hover:bg-indigoInk hover:text-white border border-[#CFD9E7] font-mono font-black text-xs text-indigoInk transition cursor-pointer">${ch}</button>
                      `).join("")}
                    </div>
                  `).join("")}
                </div>
              </div>
            ` : ""}
          </div>

          <!-- 右側：橫向／直向線索清單 -->
          <div class="lg:col-span-5 space-y-4">
            <div class="academy-card p-4 space-y-3">
              <h4 class="font-serif font-black text-sm text-indigoInk flex items-center gap-1.5">
                <i class="fa-solid fa-arrows-left-right text-cinnabar"></i>橫向題目（Across・${acrossWords.length}）
              </h4>
              <div class="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                ${acrossWords.map(renderClueCard).join("")}
              </div>
            </div>

            <div class="academy-card p-4 space-y-3">
              <h4 class="font-serif font-black text-sm text-indigoInk flex items-center gap-1.5">
                <i class="fa-solid fa-arrows-up-down text-indigoLight"></i>直向題目（Down・${downWords.length}）
              </h4>
              <div class="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                ${downWords.map(renderClueCard).join("")}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

      bindEvents();
    });
  };

  const bindEvents = () => {
    const presetSel = container.querySelector("#ccw-preset-sel");
    if (presetSel) presetSel.onchange = () => { selectedPreset = presetSel.value; };

    const startBtn = container.querySelector("#ccw-start-btn");
    if (startBtn) {
      startBtn.onclick = async () => {
        if (isStarting) return;
        isStarting = true;
        render();
        try {
          const puzzle = generateCrosswordPuzzle(wordBank, selectedPreset);
          if (!puzzle) {
            window.showToast?.("題庫單字不足，無法產生縱橫填字盤面！", "warn");
          } else {
            drafts = {};
            selectedWordId = null;
            feedbackMsg = "";
            await startNewCoopCrosswordRoom(groupId, puzzle, { presetKey: selectedPreset }, db);
            window.SoundFX?.playTap?.();
            window.showToast?.(`已開啟全新 ${puzzle.size}×${puzzle.size} 合作 Crossword 盤面！`, "success");
          }
        } catch (err) {
          window.showToast?.(err?.message || "開盤失敗", "warn");
        } finally {
          isStarting = false;
          render();
        }
      };
    }

    const endBtn = container.querySelector("#ccw-end-btn");
    if (endBtn) {
      endBtn.onclick = async () => {
        if (!window.confirm("確定要提前結束並向全組公布所有填字答案嗎？")) return;
        try {
          await endCoopCrosswordRoom(groupId, db);
          window.showToast?.("已結束本盤合作 Crossword 並公布答案", "info");
        } catch (err) {
          window.showToast?.(err?.message || "結束失敗", "warn");
        }
      };
    }

    const claimBtn = container.querySelector("#ccw-claim-reward-btn");
    if (claimBtn && room) {
      claimBtn.onclick = async () => {
        const rewardPts = Number(room.rewardPts || COOP_CW_REWARDS[room.presetKey] || 25);
        const res = await claimCoopClearReward(groupId, "crosswordRoom", rewardPts, db);
        if (res.ok) {
          window.SoundFX?.playCoin?.();
          window.showToast?.(`🎉 已領取合作 Crossword 通關獎勵 +${res.pts} pts！`, "success");
        } else if (res.reason === "ALREADY") {
          window.showToast?.("你已領過本盤通關獎勵囉！", "info");
        }
      };
    }

    // 點擊線索卡切換作答單字
    container.querySelectorAll(".ccw-clue-card").forEach((card) => {
      card.onclick = () => {
        const id = Number(card.getAttribute("data-select-clue"));
        if (Number.isNaN(id) || !room) return;
        selectedWordId = id;
        const { words, grid } = buildBoardMatrix(room);
        const clue = words.find((w) => w.id === id);
        if (clue) {
          activeSlotIdx = findNextEditableIdx(getClueCells(grid, clue), 0);
        }
        window.SoundFX?.playTap?.();
        render();
      };
    });

    // 點擊棋盤格選字（交叉格重複點可切換橫／直）
    container.querySelectorAll(".ccw-cell").forEach((btn) => {
      btn.onclick = () => {
        if (!room) return;
        const r = Number(btn.dataset.r);
        const c = Number(btn.dataset.c);
        const { words, grid } = buildBoardMatrix(room);
        const cell = grid[r]?.[c];
        if (!cell) return;
        let nextId = selectedWordId;
        if (cell.acrossId !== null && cell.downId !== null) {
          nextId = selectedWordId === cell.acrossId ? cell.downId : cell.acrossId;
        } else {
          nextId = cell.acrossId !== null ? cell.acrossId : cell.downId;
        }
        if (nextId === null || nextId === undefined) return;
        selectedWordId = nextId;
        const clue = words.find((w) => w.id === nextId);
        if (clue) {
          const cells = getClueCells(grid, clue);
          const clickedIdx = cells.findIndex((x) => x.r === r && x.c === c);
          if (clickedIdx >= 0 && !cells[clickedIdx].cell.lockedByGive && !cells[clickedIdx].cell.lockedBySolve) {
            activeSlotIdx = clickedIdx;
          } else {
            activeSlotIdx = findNextEditableIdx(cells, 0);
          }
        }
        window.SoundFX?.playTap?.();
        render();
      };
    });

    // 點擊作答條中的個別格子
    container.querySelectorAll(".ccw-slot-btn").forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.getAttribute("data-slot-idx"));
        if (!Number.isNaN(idx)) {
          activeSlotIdx = idx;
          updateDraftDOM();
        }
      };
    });

    container.querySelector("#ccw-submit-btn")?.addEventListener("click", submitCurrentWord);
    container.querySelector("#ccw-bksp-btn")?.addEventListener("click", handleBackspace);
    container.querySelector("#ccw-clear-btn")?.addEventListener("click", () => {
      if (selectedWordId !== null) {
        delete drafts[selectedWordId];
        if (room) {
          const { words, grid } = buildBoardMatrix(room);
          const clue = words.find((w) => w.id === selectedWordId);
          if (clue) activeSlotIdx = findNextEditableIdx(getClueCells(grid, clue), 0);
        }
        updateDraftDOM();
      }
    });

    container.querySelectorAll(".ccw-vk-btn").forEach((btn) => {
      btn.onclick = () => handleLetterInput(btn.getAttribute("data-vk") || "");
    });
  };

  const unsubRoom = subscribeCoopGameRoom(
    groupId,
    "crosswordRoom",
    (nextRoom) => {
      const nextSig = buildRoomSig(nextRoom);
      const prevId = room?.id;
      room = nextRoom;
      if (room?.id && room.id !== prevId) {
        drafts = {};
        selectedWordId = null;
        feedbackMsg = "";
      }
      if (room?.lastEvent?.at && room.lastEvent.at > lastNotifiedEventAt) {
        lastNotifiedEventAt = room.lastEvent.at;
        if (room.lastEvent.type === "solved" && room.lastEvent.word) {
          feedbackMsg = `✨ ${room.lastEvent.actorName || "隊友"} 解開了「${room.lastEvent.clueLabel || ""}：${room.lastEvent.word}」，交叉字母已助攻全組！`;
          feedbackTone = "success";
        }
      }
      if (nextSig === lastRoomSig && container.children.length > 0) {
        return;
      }
      lastRoomSig = nextSig;
      render();
    },
    (state) => {
      if (connState === state) return;
      connState = state;
      render();
    },
    db
  );

  const unsubPresence = enterCoopGamePresence(groupId, "crosswordRoom", db);

  return () => {
    destroyed = true;
    document.removeEventListener("keydown", onKeyDown);
    try { unsubRoom(); } catch {}
    try { unsubPresence(); } catch {}
  };
}

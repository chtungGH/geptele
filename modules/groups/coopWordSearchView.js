// modules/groups/coopWordSearchView.js?v=20261210q
// GEPT Oxford Club — 共學小組「合作 Word Search（字海尋寶）」多人即時互動舞台
// 特色：
// 1. 僅老師／管理人可開新盤（9×9 / 11×11 / 13×13）與結算
// 2. 全組同步彩色半透明螢光筆畫線，清單標註「〇〇找到」，同字全組只算 1 次
// 3. 個人獨立切換「👀 看英文找字」⇄「🧠 看中文找英文」不影響隊友，並支援 A4 學習單列印
// 4. 支援 8 方向磁吸拖曳與兩點點擊、即時在線人員列、斷線重連燈、MVP 貢獻榜與通關獎勵領取

import { escapeHtml, renderSpeakBtnHtml } from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import {
  WORDSEARCH_PRESETS,
  generateWordSearchPuzzle,
  snapLineBetween,
  printWordSearchA4
} from "../../assets/js/wordSearchEngine.js?v=20261212a";
import {
  COOP_WS_REWARDS,
  subscribeCoopGameRoom,
  enterCoopGamePresence,
  startNewCoopWordSearchRoom,
  claimCoopWordSearchWord,
  endCoopWordSearchRoom,
  claimCoopClearReward,
  buildCoopContributorRank
} from "../../assets/js/groupCoopGamesStore.js?v=20261212a";
import { isUsingLocalSandbox } from "../../assets/js/groupStore.js?v=20261212a";

function reconstructGrid(gridFlat, size) {
  const s = Number(size || 11);
  const str = String(gridFlat || "");
  const grid = [];
  for (let r = 0; r < s; r++) {
    const row = [];
    for (let c = 0; c < s; c++) {
      row.push(str[r * s + c] || "A");
    }
    grid.push(row);
  }
  return grid;
}

function getWordCells(w) {
  const dr = Math.sign((w.er ?? w.sr) - w.sr);
  const dc = Math.sign((w.ec ?? w.sc) - w.sc);
  const steps = Math.max(Math.abs((w.er ?? w.sr) - w.sr), Math.abs((w.ec ?? w.sc) - w.sc));
  const cells = [];
  for (let i = 0; i <= steps; i++) {
    cells.push({ r: w.sr + dr * i, c: w.sc + dc * i });
  }
  return cells;
}

function sameEndpointLine(cells, w) {
  if (!cells || cells.length < 2) return false;
  const a = cells[0];
  const b = cells[cells.length - 1];
  const fwd = a.r === w.sr && a.c === w.sc && b.r === w.er && b.c === w.ec;
  const rev = a.r === w.er && a.c === w.ec && b.r === w.sr && b.c === w.sc;
  return fwd || rev;
}

/**
 * 掛載「合作 Word Search」至指定容器
 * @returns {() => void} unmount cleanup
 */
export function mountCoopWordSearchView(container, {
  groupId,
  groupName = "共學小組",
  canManage = false,
  uid = "50TEST",
  membersMap = {},
  wordBank = [],
  db = null
} = {}) {
  if (!container || !groupId) return () => {};

  let destroyed = false;
  let room = null;
  let connState = "online";
  let selectedPreset = "medium";
  let clueMode = "en"; // 個人視角：en | zh
  let dragStart = null;
  let dragCells = [];
  let isDragging = false;
  let feedbackMsg = "";
  let feedbackTone = "info";
  let lastNotifiedEventAt = 0;
  let isStarting = false;

  const setFeedback = (msg, tone = "info") => {
    feedbackMsg = msg;
    feedbackTone = tone;
    const el = container.querySelector("#cws-feedback");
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

  const renderSvgOverlay = () => {
    const svg = container.querySelector("#cws-svg-overlay");
    if (!svg || !room) return;
    const size = Number(room.size || 11);
    const words = Array.isArray(room.words) ? room.words : Object.values(room.words || {});
    const foundMap = room.found || {};
    const cellSpan = 100 / size;
    const strokeW = cellSpan * 0.72;

    const lines = [];
    words.forEach((w) => {
      const f = foundMap[`w_${w.id}`];
      if (!f && room.status !== "ended") return;
      const x1 = (w.sc + 0.5) * cellSpan;
      const y1 = (w.sr + 0.5) * cellSpan;
      const x2 = (w.ec + 0.5) * cellSpan;
      const y2 = (w.er + 0.5) * cellSpan;
      const color = f ? (w.color || "#2E6F5E") : "#94A3B8";
      const opacity = f ? "0.34" : "0.22";
      lines.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" opacity="${opacity}" />`
      );
    });

    if (dragCells.length >= 1) {
      const first = dragCells[0];
      const last = dragCells[dragCells.length - 1];
      const x1 = (first.c + 0.5) * cellSpan;
      const y1 = (first.r + 0.5) * cellSpan;
      const x2 = (last.c + 0.5) * cellSpan;
      const y2 = (last.r + 0.5) * cellSpan;
      lines.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1B365D" stroke-width="${strokeW}" stroke-linecap="round" opacity="0.30" />`
      );
    }

    svg.innerHTML = lines.join("");
  };

  const updateDragPreviewDOM = () => {
    const selSet = new Set(dragCells.map((c) => `${c.r},${c.c}`));
    container.querySelectorAll(".cws-cell").forEach((el) => {
      const key = `${el.dataset.r},${el.dataset.c}`;
      el.classList.toggle("ring-2", selSet.has(key));
      el.classList.toggle("ring-indigoInk", selSet.has(key));
      el.classList.toggle("bg-amber-100/80", selSet.has(key));
    });
    const previewEl = container.querySelector("#cws-live-letters");
    if (previewEl && room) {
      if (dragCells.length === 0) {
        previewEl.textContent = "拖曳或點擊起點→終點畫出單字";
      } else {
        const grid = reconstructGrid(room.gridFlat, room.size);
        previewEl.textContent = dragCells.map((c) => grid[c.r]?.[c.c] || "").join("");
      }
    }
    renderSvgOverlay();
  };

  const trySubmitSelection = async (cells) => {
    if (!room || room.status !== "playing" || !cells || cells.length < 2) return;
    const words = Array.isArray(room.words) ? room.words : Object.values(room.words || {});
    const foundMap = room.found || {};
    const matched = words.find((w) => sameEndpointLine(cells, w));
    if (!matched) {
      if (cells.length >= 3) {
        window.SoundFX?.playWrong?.();
        setFeedback("這條線不是目標單字喔，再試試看！", "error");
      }
      return;
    }

    if (foundMap[`w_${matched.id}`]) {
      setFeedback(`「${matched.upper}」已經被 ${foundMap[`w_${matched.id}`].name || "隊友"} 找過囉！`, "warn");
      return;
    }

    const res = await claimCoopWordSearchWord(groupId, matched, {}, db);
    if (res.ok) {
      window.SoundFX?.playCoin?.();
      if (res.cleared) {
        setFeedback(`🎉 太神了！你找到最後一字「${matched.upper}」，全組通關成功！`, "success");
      } else {
        setFeedback(`✨ 搶先找到「${matched.upper}」（${matched.zh}）！全組同步畫線！`, "success");
      }
    } else if (res.reason === "DUPLICATE") {
      setFeedback(`⚡ 「${matched.upper}」剛剛被 ${res.finderName} 搶先一步找到囉！`, "warn");
    }
  };

  const getCellFromPoint = (clientX, clientY) => {
    const el = document.elementFromPoint(clientX, clientY);
    const cellEl = el?.closest?.(".cws-cell");
    if (!cellEl) return null;
    return { r: Number(cellEl.dataset.r), c: Number(cellEl.dataset.c) };
  };

  const onWindowPointerMove = (e) => {
    if (!isDragging || !dragStart || !room || room.status !== "playing") return;
    const cell = getCellFromPoint(e.clientX, e.clientY);
    if (!cell) return;
    dragCells = snapLineBetween(dragStart, cell, Number(room.size || 11));
    updateDragPreviewDOM();
  };

  const onWindowPointerUp = async () => {
    if (!isDragging) return;
    isDragging = false;
    const picked = [...dragCells];
    if (picked.length >= 2) {
      dragStart = null;
      dragCells = [];
      updateDragPreviewDOM();
      await trySubmitSelection(picked);
    } else {
      // 保留單點起點供「兩點點擊模式」使用
      updateDragPreviewDOM();
    }
  };

  window.addEventListener("pointermove", onWindowPointerMove);
  window.addEventListener("pointerup", onWindowPointerUp);

  const renderConnBadge = () => {
    if (connState === "online") {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-jade text-[11px] font-black"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>雲端即時連線</span>`;
    }
    if (connState === "reconnecting") {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-black"><span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>斷線重連中</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigoInk text-[11px] font-black"><i class="fa-solid fa-flask text-[10px]"></i>本機沙盒同步</span>`;
  };

  const render = () => {
    if (destroyed) return;

    const onlineList = Object.values(room?.online || {}).filter((u) => u && u.uid);
    const words = room ? (Array.isArray(room.words) ? room.words : Object.values(room.words || {})) : [];
    const foundMap = room?.found || {};
    const foundCount = Object.keys(foundMap).length;
    const totalWords = words.length;
    const pct = totalWords > 0 ? Math.round((foundCount / totalWords) * 100) : 0;
    const isPlaying = room?.status === "playing";
    const isCleared = Boolean(room && totalWords > 0 && foundCount >= totalWords);
    const rankList = buildCoopContributorRank(foundMap);
    const myClaimed = Boolean(room?.rewardClaimed?.[uid]);
    const rewardPts = Number(room?.rewardPts || COOP_WS_REWARDS[room?.presetKey] || 25);

    const managerBarHtml = canManage ? `
      <div class="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-paper border border-[#CFD9E7]">
        <span class="text-xs font-black text-indigoInk"><i class="fa-solid fa-crown text-gilded mr-1"></i>老師／管理人控制台：</span>
        <select id="cws-preset-sel" class="bg-white border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 text-xs font-bold text-indigoInk cursor-pointer">
          <option value="easy" ${selectedPreset === "easy" ? "selected" : ""}>9×9 入門盤（+20 pts）</option>
          <option value="medium" ${selectedPreset === "medium" ? "selected" : ""}>11×11 標準盤（+30 pts）</option>
          <option value="hard" ${selectedPreset === "hard" ? "selected" : ""}>13×13 大師盤（+45 pts）</option>
        </select>
        <button type="button" id="cws-start-btn" ${isStarting ? "disabled" : ""} class="px-3.5 py-1.5 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black shadow-sm cursor-pointer btn-storybook disabled:opacity-50">
          <i class="fa-solid fa-magnifying-glass-plus mr-1"></i>${room ? "開一盤新字海" : "開啟合作字海盤"}
        </button>
        ${isPlaying ? `
          <button type="button" id="cws-end-btn" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-cinnabar border border-rose-200 text-xs font-black cursor-pointer">
            <i class="fa-solid fa-flag-checkered mr-1"></i>結束並公布答案
          </button>
        ` : ""}
      </div>
    ` : `
      <div class="px-3.5 py-2 rounded-xl bg-paper border border-[#D8E0EB] text-xs font-bold text-mutedText flex items-center gap-2">
        <i class="fa-solid fa-lock text-indigoInk"></i>
        <span>由老師或小組管理人統一開啟與更換合作字海盤面，全組一起畫線找單字！</span>
      </div>
    `;

    if (!room) {
      container.innerHTML = `
        <div class="space-y-4">
          <div class="academy-card p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="seal-stamp text-xs px-2.5 py-0.5">合作字海尋寶</span>
                <h3 class="font-serif font-black text-lg text-indigoInk">全組同盤找單字・即時彩色畫線</h3>
              </div>
              ${renderConnBadge()}
            </div>
            ${managerBarHtml}
            <div class="p-8 rounded-2xl bg-paper border border-dashed border-[#CFD9E7] text-center space-y-2.5">
              <div class="text-4xl">🔍</div>
              <div class="font-serif font-black text-base text-indigoInk">目前尚未開啟合作 Word Search 盤面</div>
              <p class="text-xs text-mutedText max-w-md mx-auto leading-relaxed">
                ${canManage
                  ? "請選擇上方盤面大小（9×9 / 11×11 / 13×13），點擊「開啟合作字海盤」即可邀請全組一起尋寶！"
                  : "請稍候老師或管理人開盤，開盤後畫面會自動同步進入字海！"}
              </p>
            </div>
          </div>
        </div>
      `;
      bindEvents();
      return;
    }

    const size = Number(room.size || 11);
    const grid = reconstructGrid(room.gridFlat, size);
    const cellTextCls = size <= 9 ? "text-base sm:text-lg" : size <= 11 ? "text-sm sm:text-base" : "text-xs sm:text-sm";
    const sandboxSimBtn = isUsingLocalSandbox() && isPlaying ? `
      <button type="button" id="cws-sim-teammate" class="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-[11px] font-black cursor-pointer">
        🤖 模擬隊友找 1 字
      </button>
    ` : "";

    container.innerHTML = `
      <div class="space-y-4">
        <!-- 頂部狀態與控制列 -->
        <div class="academy-card p-4 sm:p-5 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-black ${isPlaying ? "bg-emerald-100 text-jade" : "bg-amber-100 text-amber-950"}">
                ${isPlaying ? "🔍 團隊尋寶進行中" : isCleared ? "🏆 全組尋寶通關！" : "🏁 本盤已結算"}
              </span>
              <span class="text-xs font-black text-indigoInk">${size}×${size} 盤面・共 ${totalWords} 字</span>
              <span class="text-xs font-bold text-mutedText">開盤：${escapeHtml(room.createdByName || "管理人")}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              ${sandboxSimBtn}
              ${renderConnBadge()}
            </div>
          </div>

          ${managerBarHtml}

          <!-- 在線組員 ＋ 個人視角工具列 -->
          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E9EFF6]">
            <div class="flex items-center gap-1.5 flex-wrap text-xs">
              <span class="font-bold text-mutedText">線上夥伴（${onlineList.length}）：</span>
              ${onlineList.length === 0 ? `<span class="text-mutedText">等待夥伴上線...</span>` : onlineList.map((u) => `
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-paper border border-[#CFD9E7] font-bold text-indigoInk text-[11px]">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>${escapeHtml(u.name || u.uid)}
                </span>
              `).join("")}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <div class="inline-flex rounded-xl bg-paperDark p-0.5 border border-[#CFD9E7] text-[11px] font-black">
                <button type="button" id="cws-clue-en" class="px-2.5 py-1 rounded-lg cursor-pointer transition ${clueMode === "en" ? "bg-indigoInk text-white" : "text-mutedText hover:text-indigoInk"}">👀 看英文找字</button>
                <button type="button" id="cws-clue-zh" class="px-2.5 py-1 rounded-lg cursor-pointer transition ${clueMode === "zh" ? "bg-indigoInk text-white" : "text-mutedText hover:text-indigoInk"}">🧠 看中文找英文</button>
              </div>
              <button type="button" id="cws-print-btn" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-[11px] font-black cursor-pointer">
                🖨️ 印 A4 單
              </button>
            </div>
          </div>

          <!-- 團隊進度條 -->
          <div class="space-y-1">
            <div class="flex items-center justify-between text-xs font-black">
              <span class="text-indigoInk">全組進度：<strong class="text-jade font-mono">${foundCount} / ${totalWords}</strong> 字（${pct}%）</span>
              <span id="cws-live-letters" class="font-mono text-cinnabar tracking-widest">${isPlaying ? "拖曳或點擊起點→終點畫出單字" : "可點擊下方單字聽發音或看詳解"}</span>
            </div>
            <div class="w-full h-2.5 rounded-full bg-paperDark overflow-hidden border border-[#CFD9E7]">
              <div class="h-full bg-gradient-to-r from-jade to-emerald-400 transition-all duration-300" style="width:${pct}%"></div>
            </div>
          </div>

          <div id="cws-feedback" class="${feedbackMsg ? "" : "hidden"} px-3.5 py-2 rounded-xl border text-xs font-black text-center ${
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
                  ${isCleared ? "🎉 全組攜手找齊所有單字！通關大成功！" : `🏁 本盤已由 ${escapeHtml(room.endedByName || "管理人")} 結束並公布答案`}
                </h4>
                <p class="text-xs text-mutedText mt-0.5">
                  全組共找到 ${foundCount}/${totalWords} 個單字${isCleared ? `，每位成員皆可領取團隊通關獎勵 +${rewardPts} pts！` : "。"}
                </p>
              </div>
              ${isCleared ? (
                myClaimed
                  ? `<span class="px-4 py-2 rounded-xl bg-emerald-100 border border-emerald-300 text-jade text-xs font-black">✅ 已領取 +${rewardPts} pts</span>`
                  : `<button type="button" id="cws-claim-reward-btn" class="px-5 py-2.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow cursor-pointer btn-storybook">🎁 領取通關獎勵 +${rewardPts} pts</button>`
              ) : ""}
            </div>
            ${rankList.length > 0 ? `
              <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-200/80">
                <span class="text-xs font-black text-indigoInk">🏆 本盤 MVP 貢獻榜：</span>
                ${rankList.map((r, idx) => `
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-amber-300 text-xs font-black text-indigoInk">
                    <span>${idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`}</span>
                    <span>${escapeHtml(r.name)}</span>
                    <span class="text-jade font-mono">${r.count} 字</span>
                  </span>
                `).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}

        <!-- 主體：左盤面 ＋ 右單字清單與即時貢獻 -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div class="lg:col-span-7 academy-card p-3 sm:p-5 flex flex-col items-center">
            <div class="relative w-full max-w-[490px] aspect-square select-none touch-none rounded-2xl border-2 border-indigoInk/25 bg-white p-1.5 shadow-inner">
              <svg id="cws-svg-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" class="absolute inset-1.5 w-[calc(100%-0.75rem)] h-[calc(100%-0.75rem)] pointer-events-none z-10"></svg>
              <div id="cws-grid" class="relative z-20 grid w-full h-full" style="grid-template-columns: repeat(${size}, minmax(0, 1fr)); grid-template-rows: repeat(${size}, minmax(0, 1fr));">
                ${grid.map((row, r) => row.map((ch, c) => `
                  <button type="button" data-r="${r}" data-c="${c}" class="cws-cell flex items-center justify-center font-mono font-black ${cellTextCls} text-indigoInk rounded-md hover:bg-indigo-50/60 transition cursor-pointer">
                    ${escapeHtml(ch)}
                  </button>
                `).join("")).join("")}
              </div>
            </div>
          </div>

          <div class="lg:col-span-5 space-y-4">
            <div class="academy-card p-4 space-y-3">
              <div class="flex items-center justify-between">
                <h4 class="font-serif font-black text-base text-indigoInk">
                  <i class="fa-solid fa-list-check text-jade mr-1.5"></i>尋寶單字清單（${foundCount}/${totalWords}）
                </h4>
                <span class="text-[11px] font-bold text-mutedText">${clueMode === "zh" ? "中文提示挑戰" : "英文單字對照"}</span>
              </div>
              <div class="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                ${words.map((w) => {
                  const f = foundMap[`w_${w.id}`];
                  const showWordText = Boolean(f || !isPlaying || clueMode === "en");
                  const isMine = f && f.uid === uid;
                  return `
                    <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition ${
                      f ? "bg-emerald-50/70 border-emerald-200" : "bg-paper border-[#D8E0EB]"
                    }">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${f ? escapeHtml(w.color || "#2E6F5E") : "#CBD5E1"}"></span>
                          ${showWordText ? `
                            <span class="font-mono font-black text-sm ${f ? "line-through text-emerald-900" : "text-indigoInk"}">${escapeHtml(w.upper)}</span>
                          ` : `
                            <span class="font-mono font-black text-xs text-mutedText tracking-widest">${"•".repeat(w.upper.length)} (${w.upper.length}字)</span>
                          `}
                          ${f ? `
                            <span class="px-1.5 py-0.5 rounded-full text-[10px] font-black ${isMine ? "bg-amber-100 text-amber-950 border border-amber-300" : "bg-sky-100 text-sky-900 border border-sky-200"}">
                              ${escapeHtml(f.name || "隊友")}找到
                            </span>
                          ` : ""}
                        </div>
                        <div class="text-[11px] text-mutedText truncate mt-0.5">
                          ${w.pos ? `<span class="font-mono mr-1">${escapeHtml(w.pos)}</span>` : ""}${escapeHtml(w.zh || "")}
                        </div>
                      </div>
                      <div class="flex items-center gap-1 shrink-0">
                        ${(f || !isPlaying || clueMode === "en") ? renderSpeakBtnHtml(w.word, { size: "xs" }) : ""}
                        ${(f || !isPlaying) ? renderWordDetailBtnHtml(w.wordId || w.word, { word: w.word, label: "詳解", size: "xs" }) : ""}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>

            ${rankList.length > 0 && isPlaying ? `
              <div class="academy-card p-4 space-y-2">
                <h4 class="font-serif font-black text-sm text-indigoInk"><i class="fa-solid fa-ranking-star text-gilded mr-1.5"></i>即時尋寶貢獻</h4>
                <div class="flex flex-wrap gap-1.5">
                  ${rankList.map((r, i) => `
                    <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-paper border border-[#CFD9E7] text-xs font-black text-indigoInk">
                      <span>${i === 0 ? "🥇" : i === 1 ? "🥈" : `#${i + 1}`}</span>
                      <span>${escapeHtml(r.name)}</span>
                      <span class="text-jade font-mono">${r.count}</span>
                    </span>
                  `).join("")}
                </div>
              </div>
            ` : ""}
          </div>
        </div>
      </div>
    `;

    renderSvgOverlay();
    bindEvents();
  };

  const bindEvents = () => {
    const presetSel = container.querySelector("#cws-preset-sel");
    if (presetSel) {
      presetSel.onchange = () => { selectedPreset = presetSel.value; };
    }

    const startBtn = container.querySelector("#cws-start-btn");
    if (startBtn) {
      startBtn.onclick = async () => {
        if (isStarting) return;
        isStarting = true;
        render();
        try {
          const puzzle = generateWordSearchPuzzle(wordBank, selectedPreset);
          if (!puzzle) {
            window.showToast?.("題庫可用單字不足，無法產生字海盤面！", "warn");
          } else {
            dragStart = null;
            dragCells = [];
            feedbackMsg = "";
            await startNewCoopWordSearchRoom(groupId, puzzle, { presetKey: selectedPreset }, db);
            window.SoundFX?.playTap?.();
            window.showToast?.(`已開啟全新 ${puzzle.size}×${puzzle.size} 合作 Word Search 盤面！`, "success");
          }
        } catch (err) {
          window.showToast?.(err?.message || "開盤失敗", "warn");
        } finally {
          isStarting = false;
          render();
        }
      };
    }

    const endBtn = container.querySelector("#cws-end-btn");
    if (endBtn) {
      endBtn.onclick = async () => {
        if (!window.confirm("確定要提前結束並向全組公布所有單字答案嗎？")) return;
        try {
          await endCoopWordSearchRoom(groupId, db);
          window.showToast?.("已結束本盤合作 Word Search 並公布答案", "info");
        } catch (err) {
          window.showToast?.(err?.message || "結束失敗", "warn");
        }
      };
    }

    const clueEnBtn = container.querySelector("#cws-clue-en");
    if (clueEnBtn) {
      clueEnBtn.onclick = () => {
        clueMode = "en";
        window.SoundFX?.playTap?.();
        render();
      };
    }
    const clueZhBtn = container.querySelector("#cws-clue-zh");
    if (clueZhBtn) {
      clueZhBtn.onclick = () => {
        clueMode = "zh";
        window.SoundFX?.playTap?.();
        render();
      };
    }

    const printBtn = container.querySelector("#cws-print-btn");
    if (printBtn && room) {
      printBtn.onclick = () => {
        const size = Number(room.size || 11);
        const grid = reconstructGrid(room.gridFlat, size);
        const words = Array.isArray(room.words) ? room.words : Object.values(room.words || {});
        const fakePuzzle = {
          size,
          grid,
          preset: WORDSEARCH_PRESETS[room.presetKey] || WORDSEARCH_PRESETS.medium,
          placed: words.map((w) => ({ ...w, cells: getWordCells(w) }))
        };
        printWordSearchA4(fakePuzzle, { clueMode, libraryName: `${groupName} 合作字海`, userId: uid });
      };
    }

    const simBtn = container.querySelector("#cws-sim-teammate");
    if (simBtn && room) {
      simBtn.onclick = async () => {
        const words = Array.isArray(room.words) ? room.words : Object.values(room.words || {});
        const foundMap = room.found || {};
        const remaining = words.filter((w) => !foundMap[`w_${w.id}`]);
        if (remaining.length === 0) return;
        const pick = remaining[Math.floor(Math.random() * remaining.length)];
        const others = Object.values(membersMap || {}).filter((m) => m && m.uid && m.uid !== uid);
        const bot = others.length > 0
          ? others[Math.floor(Math.random() * others.length)]
          : { uid: "DEMO_AMY", name: "林小美 Amy" };
        const res = await claimCoopWordSearchWord(groupId, pick, { overrideActor: { uid: bot.uid, name: bot.name } }, db);
        if (res.ok) {
          window.SoundFX?.playTap?.();
          setFeedback(`✨ 隊友 ${bot.name} 剛剛找到了「${pick.upper}」（${pick.zh}）！`, "info");
        }
      };
    }

    const claimBtn = container.querySelector("#cws-claim-reward-btn");
    if (claimBtn && room) {
      claimBtn.onclick = async () => {
        const rewardPts = Number(room.rewardPts || COOP_WS_REWARDS[room.presetKey] || 25);
        const res = await claimCoopClearReward(groupId, "wordSearchRoom", rewardPts, db);
        if (res.ok) {
          window.SoundFX?.playCoin?.();
          window.showToast?.(`🎉 已領取合作 Word Search 通關獎勵 +${res.pts} pts！`, "success");
        } else if (res.reason === "ALREADY") {
          window.showToast?.("你已領過本盤通關獎勵囉！", "info");
        }
      };
    }

    // 盤面格子互動：支援拖曳 + 兩點點擊
    container.querySelectorAll(".cws-cell").forEach((cellEl) => {
      cellEl.onpointerdown = async (e) => {
        if (!room || room.status !== "playing") return;
        e.preventDefault();
        const pos = { r: Number(cellEl.dataset.r), c: Number(cellEl.dataset.c) };
        const size = Number(room.size || 11);

        // 若已先點過起點，點第二格直接連線驗證
        if (dragStart && !isDragging && (dragStart.r !== pos.r || dragStart.c !== pos.c)) {
          const line = snapLineBetween(dragStart, pos, size);
          dragStart = null;
          dragCells = [];
          updateDragPreviewDOM();
          await trySubmitSelection(line);
          return;
        }

        isDragging = true;
        dragStart = pos;
        dragCells = [pos];
        updateDragPreviewDOM();
      };
    });
  };

  const unsubRoom = subscribeCoopGameRoom(
    groupId,
    "wordSearchRoom",
    (nextRoom) => {
      const prevId = room?.id;
      room = nextRoom;
      if (room?.id && room.id !== prevId) {
        dragStart = null;
        dragCells = [];
        feedbackMsg = "";
      }
      if (room?.lastEvent?.at && room.lastEvent.at > lastNotifiedEventAt) {
        lastNotifiedEventAt = room.lastEvent.at;
        if (room.lastEvent.type === "found" && room.lastEvent.word) {
          feedbackMsg = `✨ ${room.lastEvent.actorName || "隊友"} 找到了「${room.lastEvent.word}」！`;
          feedbackTone = "success";
        }
      }
      render();
    },
    (state) => {
      connState = state;
      render();
    },
    db
  );

  const unsubPresence = enterCoopGamePresence(groupId, "wordSearchRoom", db);

  return () => {
    destroyed = true;
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onWindowPointerUp);
    try { unsubRoom(); } catch {}
    try { unsubPresence(); } catch {}
  };
}

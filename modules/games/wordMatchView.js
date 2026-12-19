// modules/games/wordMatchView.js?v=20261210n
// GEPT Oxford Club — 單字配對消消樂（Word Match）
// 三大玩法模式：
// 1. 👀 中英快配（en-zh）：看英文配中文，配對即消＋連擊 Combo 衝分
// 2. 🔊 聽音配對（audio-zh）：聽英文發音配中文，專攻 GEPT 初級聽力辨識
// 3. 🃏 記憶翻牌（memory）：背面翻牌記位置配對中英文，同時訓練記憶力與字彙

import {
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  formatRateLabel,
  renderRateSelectHtml,
  renderSpeakBtnHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "../../assets/js/wordDetailModal.js?v=20261212a";
import {
  SYSTEM_LIBRARY_ID,
  getLibraryMeta,
  getWordText,
  getWordZh,
  getWordPos
} from "../../assets/js/wordMastery.js?v=20261212a";

export const WORDMATCH_MODES = [
  { key: "en-zh", label: "👀 中英快配", desc: "點選英文與對應中文快速配對消除，連擊衝高分！" },
  { key: "audio-zh", label: "🔊 聽音配對", desc: "點擊喇叭卡聽英文發音，找出對應中文卡片！" },
  { key: "memory", label: "🃏 記憶翻牌", desc: "一次翻開兩張卡記住位置，把所有中英組合找齊！" }
];

export const WORDMATCH_SIZES = [
  { pairs: 6, label: "6 組（12 張・入門）", points: 15 },
  { pairs: 8, label: "8 組（16 張・標準）", points: 25 },
  { pairs: 10, label: "10 組（20 張・大師）", points: 35 }
];

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function launchWordMatchGame({
  stageEl,
  menuEl,
  fullBank,
  masteryConfig,
  getSelectedLibId,
  setSelectedLibId,
  renderLibSelectOptions,
  getSessionRate,
  setSessionRate,
  store,
  db,
  getActiveUserId,
  initialMode = "en-zh",
  initialPairs = 6,
  registerCleanup
}) {
  let currentMode = WORDMATCH_MODES.some((m) => m.key === initialMode) ? initialMode : "en-zh";
  let currentPairs = WORDMATCH_SIZES.some((s) => s.pairs === Number(initialPairs)) ? Number(initialPairs) : 6;

  let chosenWords = []; // [{ idKey, word, zh, pos, item }]
  let cards = [];       // [{ cid, pairId, side: "en"|"zh", label, sub, audioIdx, matched, flipped }]
  let selectedIds = []; // 當前選中/翻開的 1~2 張卡片 cid
  let mismatchIds = []; // 短暫顯示紅框的錯誤配對 cid
  let lockInput = false;

  let matchedPairs = 0;
  let attempts = 0;
  let combo = 0;
  let maxCombo = 0;
  let score = 0;
  let elapsedSec = 0;
  let finished = false;
  let rewardGranted = false;
  let earnedPts = 0;
  let statusBanner = { text: "", tone: "muted" };

  let clockTimer = null;
  let feedbackTimer = null;

  const clearTimers = () => {
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
    if (feedbackTimer) { clearTimeout(feedbackTimer); feedbackTimer = null; }
  };

  const cleanupAll = () => {
    clearTimers();
    stopEnglishSpeech();
  };
  if (typeof registerCleanup === "function") registerCleanup(cleanupAll);

  const pickWordsForRound = (count) => {
    let source = fullBank;
    const libId = getSelectedLibId();
    if (masteryConfig && libId && libId !== SYSTEM_LIBRARY_ID) {
      const meta = getLibraryMeta(masteryConfig, libId);
      if (!meta.isSystem) {
        const idSet = new Set(meta.ids || []);
        const sub = fullBank.filter((w) => idSet.has(w._idKey));
        if (sub.length >= count) source = sub;
        else if (sub.length > 0) source = [...sub, ...fullBank.filter((w) => !idSet.has(w._idKey))];
      }
    }

    const picked = [];
    const usedEn = new Set();
    const usedZh = new Set();
    for (const item of shuffle(source)) {
      if (picked.length >= count) break;
      const word = getWordText(item).trim();
      const zh = getWordZh(item).trim();
      if (!word || !zh) continue;
      const enKey = word.toLowerCase();
      const zhKey = zh.toLowerCase();
      if (usedEn.has(enKey) || usedZh.has(zhKey)) continue;
      usedEn.add(enKey);
      usedZh.add(zhKey);
      picked.push({
        idKey: item._idKey || enKey,
        word,
        zh,
        pos: getWordPos(item),
        item
      });
    }
    return picked;
  };

  const initRound = () => {
    clearTimers();
    stopEnglishSpeech();
    chosenWords = pickWordsForRound(currentPairs);
    if (chosenWords.length < 3) {
      window.showToast?.("可用單字不足，無法開啟配對遊戲！", "warn");
      return false;
    }

    const rawCards = [];
    chosenWords.forEach((w, idx) => {
      rawCards.push({
        cid: `en_${idx}`,
        pairId: idx,
        side: "en",
        word: w.word,
        pos: w.pos,
        zh: w.zh,
        item: w.item,
        audioNum: idx + 1,
        matched: false
      });
      rawCards.push({
        cid: `zh_${idx}`,
        pairId: idx,
        side: "zh",
        word: w.word,
        pos: w.pos,
        zh: w.zh,
        item: w.item,
        audioNum: idx + 1,
        matched: false
      });
    });

    cards = shuffle(rawCards);
    // 重新編號聽音卡序號讓顯示順眼 (#1 ~ #N)
    let aNum = 1;
    cards.forEach((c) => { if (c.side === "en") c.audioNum = aNum++; });

    selectedIds = [];
    mismatchIds = [];
    lockInput = false;
    matchedPairs = 0;
    attempts = 0;
    combo = 0;
    maxCombo = 0;
    score = 0;
    elapsedSec = 0;
    finished = false;
    rewardGranted = false;
    earnedPts = 0;

    const modeMeta = WORDMATCH_MODES.find((m) => m.key === currentMode) || WORDMATCH_MODES[0];
    statusBanner = { text: modeMeta.desc, tone: "muted" };

    if (currentMode === "audio-zh" && window.SoundFX?.isMuted?.()) {
      window.showToast?.("提醒：目前已靜音，請點右上角頭像開啟聲音才能暢玩「聽音配對」喔！", "warn");
    }

    clockTimer = setInterval(() => {
      if (finished) { clearTimers(); return; }
      elapsedSec++;
      const el = stageEl.querySelector("#wm-clock-text");
      if (el) el.textContent = formatClock(elapsedSec);
    }, 1000);

    return true;
  };

  const finishRound = async () => {
    if (finished) return;
    finished = true;
    clearTimers();
    stopEnglishSpeech();
    window.SoundFX?.playVictory?.();

    if (!rewardGranted) {
      rewardGranted = true;
      const sizeMeta = WORDMATCH_SIZES.find((s) => s.pairs === currentPairs) || WORDMATCH_SIZES[0];
      const rawPts = sizeMeta.points;
      earnedPts = rawPts;
      let wasCapped = false;
      try {
        if (store?.awardPoints) {
          const awardRes = await store.awardPoints("game", rawPts);
          earnedPts = Number(awardRes?.earnedPoints ?? 0);
          wasCapped = Boolean(awardRes?.capped);
          await store.updateProfile((p) => {
            p.practiceStats = p.practiceStats || {};
            p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
          }, "game:wordmatch");
        } else if (store?.updateProfile) {
          await store.updateProfile((p) => {
            p.points = Number(p.points || 0) + earnedPts;
            p.practiceStats = p.practiceStats || {};
            p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
          }, "game:wordmatch");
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
          ? `🎉 配對全清通關！本局實得 +${earnedPts} pts（今日單字遊戲點數已達上限）`
          : `🎉 配對全清通關！獲得 +${earnedPts} pts！`,
        "success"
      );
    }

    renderStage();
  };

  const handleCardClick = (cid) => {
    if (finished || lockInput) return;
    const card = cards.find((c) => c.cid === cid);
    if (!card || card.matched) return;

    // 聽音模式點喇叭卡時立即發音（即使已選中也可重聽！）
    if (currentMode === "audio-zh" && card.side === "en") {
      speakEnglish(card.word, { rate: getSessionRate(), userInitiated: true });
    }

    // 點同一張已選卡片：記憶翻牌不可自己蓋回；快配/聽音模式則重聽或取消選取
    if (selectedIds.includes(cid)) {
      if (currentMode === "en-zh") {
        selectedIds = selectedIds.filter((id) => id !== cid);
        renderStage();
      }
      return;
    }

    window.SoundFX?.playTap?.();

    if (selectedIds.length === 0) {
      selectedIds = [cid];
      renderStage();
      return;
    }

    const first = cards.find((c) => c.cid === selectedIds[0]);
    if (!first) {
      selectedIds = [cid];
      renderStage();
      return;
    }

    // 中英快配／聽音配對：如果連續點兩張同邊卡（例如點兩個英文卡），直接切換選取對象更順手！
    if (currentMode !== "memory" && first.side === card.side) {
      selectedIds = [cid];
      renderStage();
      return;
    }

    // 進入配對判定（兩張不同邊或記憶模式翻開第二張）
    selectedIds = [first.cid, card.cid];
    attempts++;

    const isMatch = first.pairId === card.pairId && first.side !== card.side;

    if (isMatch) {
      lockInput = true;
      combo++;
      if (combo > maxCombo) maxCombo = combo;
      const gain = 10 * Math.min(4, combo);
      score += gain;
      matchedPairs++;
      window.SoundFX?.playCorrect?.();
      statusBanner = {
        text: `🎉 配對成功！${first.word} ＝ ${first.zh}${combo >= 2 ? `（🔥 ${combo} 連擊 +${gain}分）` : `（+${gain}分）`}`,
        tone: "success"
      };

      // 先短暫亮綠，再標記消除
      first.justMatched = true;
      card.justMatched = true;
      renderStage();

      feedbackTimer = setTimeout(() => {
        first.justMatched = false;
        card.justMatched = false;
        first.matched = true;
        card.matched = true;
        selectedIds = [];
        lockInput = false;
        if (matchedPairs >= chosenWords.length) {
          finishRound();
        } else {
          renderStage();
        }
      }, currentMode === "memory" ? 550 : 320);
    } else {
      lockInput = true;
      combo = 0;
      mismatchIds = [first.cid, card.cid];
      window.SoundFX?.playWrong?.();
      statusBanner = {
        text: currentMode === "memory"
          ? "還差一點，記住這兩張卡片的位置再試一次！"
          : "這兩張不是一對喔，再試試看！",
        tone: "error"
      };
      renderStage();

      feedbackTimer = setTimeout(() => {
        mismatchIds = [];
        selectedIds = [];
        lockInput = false;
        renderStage();
      }, currentMode === "memory" ? 850 : 460);
    }
  };

  const renderStage = () => {
    const rateNow = getSessionRate();
    const accuracy = attempts > 0 ? Math.min(100, Math.round((matchedPairs / attempts) * 100)) : 100;
    const gridColsCls = currentPairs <= 6
      ? "grid-cols-3 sm:grid-cols-4"
      : currentPairs <= 8
        ? "grid-cols-4"
        : "grid-cols-4 sm:grid-cols-5";

    const toneCls = statusBanner.tone === "success"
      ? "bg-emerald-50 border-emerald-300 text-jade"
      : statusBanner.tone === "error"
        ? "bg-rose-50 border-rose-200 text-cinnabar"
        : "bg-paper border-[#D8E0EB] text-mutedText";

    stageEl.innerHTML = `
      <!-- 頂部控制列 -->
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E9EFF6]">
        <button type="button" id="wm-back" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-slate-200 text-xs sm:text-sm font-bold text-indigoInk cursor-pointer">
          ← 返回遊戲選單
        </button>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <select id="wm-mode-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
            ${WORDMATCH_MODES.map((m) => `<option value="${m.key}" ${m.key === currentMode ? "selected" : ""}>${m.label}</option>`).join("")}
          </select>
          <select id="wm-size-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-black text-indigoInk cursor-pointer">
            ${WORDMATCH_SIZES.map((s) => `<option value="${s.pairs}" ${s.pairs === currentPairs ? "selected" : ""}>${s.label}</option>`).join("")}
          </select>
          <select id="wm-stage-lib-sel" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 font-bold text-indigoInk cursor-pointer max-w-[170px]"></select>
          ${currentMode === "audio-zh" ? renderRateSelectHtml("wm-rate-sel", rateNow) : ""}
        </div>

        <div class="flex items-center gap-2">
          <span class="px-3 py-1 rounded-full bg-paperDark border border-[#CFD9E7] text-xs font-mono font-black text-indigoInk">
            <i class="fa-regular fa-clock mr-1"></i><span id="wm-clock-text">${formatClock(elapsedSec)}</span>
          </span>
          ${combo >= 2 && !finished ? `
            <span class="px-2.5 py-1 rounded-full bg-cinnabar text-white text-xs font-black animate-pulse">
              🔥 ${combo} 連擊
            </span>
          ` : ""}
          <span class="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-jade text-xs font-black">
            ${matchedPairs} / ${chosenWords.length} 組
          </span>
        </div>
      </div>

      ${!finished ? `
        <!-- 即時狀態橫幅 -->
        <div class="px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-black text-center transition ${toneCls}">
          ${escapeHtml(statusBanner.text)}
        </div>

        <!-- 卡片配對主場（配對成功採 opacity-0 保留空位，不讓其餘卡片跳位！） -->
        <div class="grid ${gridColsCls} gap-2.5 sm:gap-3">
          ${cards.map((c) => {
            const isSel = selectedIds.includes(c.cid);
            const isErr = mismatchIds.includes(c.cid);
            const isJustOk = Boolean(c.justMatched);

            // 記憶翻牌模式：未選中且未配對時顯示背面
            if (currentMode === "memory") {
              if (c.matched) {
                return `
                  <div class="min-h-[86px] sm:min-h-[98px] rounded-2xl border-2 border-dashed border-emerald-200 bg-emerald-50/35 flex flex-col items-center justify-center p-2 opacity-45 select-none">
                    <i class="fa-solid fa-check text-jade text-sm"></i>
                    <span class="text-[11px] font-bold text-jade mt-0.5 truncate max-w-full">${escapeHtml(c.side === "en" ? c.word : c.zh)}</span>
                  </div>
                `;
              }
              const faceUp = isSel || isErr || isJustOk;
              if (!faceUp) {
                return `
                  <button type="button" data-wm-cid="${escapeHtml(c.cid)}" class="wm-card-btn min-h-[86px] sm:min-h-[98px] rounded-2xl border-2 border-b-4 border-indigoInk/80 bg-gradient-to-br from-indigoInk to-indigoLight hover:brightness-110 text-amber-300 shadow-sm flex flex-col items-center justify-center gap-1 cursor-pointer transition active:translate-y-0.5">
                    <i class="fa-solid fa-graduation-cap text-xl opacity-90"></i>
                    <span class="text-[10px] font-black tracking-widest text-white/80">GEPT</span>
                  </button>
                `;
              }
              return `
                <div class="min-h-[86px] sm:min-h-[98px] rounded-2xl border-2 p-2.5 flex flex-col items-center justify-center text-center shadow-md transition ${
                  isJustOk
                    ? "bg-emerald-50 border-jade ring-2 ring-emerald-300"
                    : isErr
                      ? "bg-rose-50 border-cinnabar ring-2 ring-rose-300"
                      : "bg-white border-amber-400 ring-2 ring-amber-300/70"
                }">
                  <span class="px-1.5 py-0.5 rounded text-[9px] font-black mb-1 ${c.side === "en" ? "bg-indigo-100 text-indigoInk" : "bg-amber-100 text-amber-900"}">${c.side === "en" ? "EN" : "中文"}</span>
                  <span class="font-black text-sm sm:text-base text-indigoInk leading-snug break-words">${escapeHtml(c.side === "en" ? c.word : c.zh)}</span>
                </div>
              `;
            }

            // 中英快配 / 聽音配對：配對成功消失但保留定位
            if (c.matched) {
              return `<div class="min-h-[82px] sm:min-h-[94px] rounded-2xl pointer-events-none opacity-0" aria-hidden="true"></div>`;
            }

            const isEn = c.side === "en";
            let cardCls = isEn
              ? "bg-white border-[#CFD9E7] border-l-4 border-l-indigoInk hover:border-indigoInk text-indigoInk"
              : "bg-white border-[#CFD9E7] border-l-4 border-l-gilded hover:border-gilded text-inkText";
            if (isJustOk) cardCls = "bg-emerald-50 border-jade border-l-4 border-l-jade text-jade ring-2 ring-emerald-300 scale-95";
            else if (isErr) cardCls = "bg-rose-50 border-cinnabar border-l-4 border-l-cinnabar text-cinnabar ring-2 ring-rose-300";
            else if (isSel) cardCls = "bg-indigo-50 border-indigoInk border-l-4 border-l-cinnabar text-indigoInk ring-2 ring-indigoInk/30 shadow-md -translate-y-0.5";

            const bodyHtml = (currentMode === "audio-zh" && isEn)
              ? `
                <div class="flex flex-col items-center justify-center gap-1">
                  <span class="w-9 h-9 rounded-full ${isSel ? "bg-indigoInk text-white" : "bg-indigo-50 text-indigoInk"} flex items-center justify-center text-base shadow-xs">
                    <i class="fa-solid fa-volume-high"></i>
                  </span>
                  <span class="text-xs font-black text-indigoInk">點擊聽音 #${c.audioNum}</span>
                </div>
              `
              : isEn
                ? `
                  <span class="px-1.5 py-0.5 rounded bg-paperDark text-[9px] font-mono font-black text-mutedText mb-1">EN${c.pos ? ` · ${escapeHtml(c.pos)}` : ""}</span>
                  <span class="font-serif font-black text-base sm:text-lg leading-tight break-words">${escapeHtml(c.word)}</span>
                `
                : `
                  <span class="px-1.5 py-0.5 rounded bg-amber-50 text-[9px] font-black text-amber-800 mb-1">中文</span>
                  <span class="font-bold text-xs sm:text-sm leading-snug break-words line-clamp-3">${escapeHtml(c.zh)}</span>
                `;

            return `
              <button
                type="button"
                data-wm-cid="${escapeHtml(c.cid)}"
                class="wm-card-btn min-h-[82px] sm:min-h-[94px] rounded-2xl border-2 p-2.5 shadow-xs flex flex-col items-center justify-center text-center cursor-pointer transition ${cardCls}"
              >
                ${bodyHtml}
              </button>
            `;
          }).join("")}
        </div>

        <div class="flex justify-end pt-1">
          <button type="button" id="wm-restart-btn" class="px-4 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-bold text-indigoInk cursor-pointer">
            <i class="fa-solid fa-shuffle mr-1"></i>換一組新卡片
          </button>
        </div>
      ` : `
        <!-- 通關結算與單字複習回顧 -->
        <div class="p-5 rounded-2xl bg-emerald-50/75 border-2 border-emerald-300 space-y-4 animate-fade-in">
          <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-emerald-200">
            <div>
              <h3 class="font-serif text-xl font-black text-emerald-950">🎉 全部 ${chosenWords.length} 組單字配對通關！</h3>
              <div class="text-xs sm:text-sm font-bold text-emerald-800 mt-1 flex flex-wrap gap-3">
                <span>⏱️ 耗時 <strong>${formatClock(elapsedSec)}</strong></span>
                <span>🎯 準確率 <strong>${accuracy}%</strong></span>
                <span>🔥 最高連擊 <strong>${maxCombo} Combo</strong></span>
                <span>⭐ 得分 <strong>${score} 分</strong></span>
              </div>
            </div>
            <span class="px-3.5 py-1.5 rounded-full bg-amber-100 border border-amber-400 text-amber-950 text-sm font-black">
              <i class="fa-solid fa-coins text-amber-600 mr-1"></i>+${earnedPts} pts
            </span>
          </div>

          <div class="space-y-2">
            <div class="text-xs font-black text-indigoInk">本局配對單字總覽（點擊喇叭聽發音、點擊詳解看例句）：</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              ${chosenWords.map((w) => `
                <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-emerald-200">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="font-black text-sm text-indigoInk">${escapeHtml(w.word)}</span>
                      ${w.pos ? `<span class="text-[10px] font-mono text-mutedText">${escapeHtml(w.pos)}</span>` : ""}
                    </div>
                    <div class="text-xs text-mutedText truncate">${escapeHtml(w.zh)}</div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${renderSpeakBtnHtml(w.word, { size: "xs", rate: rateNow })}
                    ${renderWordDetailBtnHtml(w.idKey, { word: w.word, label: "詳解", size: "xs" })}
                  </div>
                </div>
              `).join("")}
            </div>
          </div>

          <div class="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" id="wm-done-menu" class="px-4 py-2 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs sm:text-sm font-bold cursor-pointer">回遊戲選單</button>
            <button type="button" id="wm-done-next" class="px-6 py-2 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white text-xs sm:text-sm font-black shadow cursor-pointer btn-storybook">
              <i class="fa-solid fa-rotate-right mr-1"></i>再玩一局
            </button>
          </div>
        </div>
      `}
    `;

    const stageLibSel = stageEl.querySelector("#wm-stage-lib-sel");
    renderLibSelectOptions(stageLibSel);
    if (stageLibSel) {
      stageLibSel.onchange = () => {
        setSelectedLibId(stageLibSel.value || SYSTEM_LIBRARY_ID);
        if (initRound()) renderStage();
      };
    }

    stageEl.querySelector("#wm-back").onclick = () => {
      cleanupAll();
      stageEl.classList.add("hidden");
      menuEl.classList.remove("hidden");
    };

    stageEl.querySelector("#wm-mode-sel").onchange = (e) => {
      currentMode = e.target.value;
      if (initRound()) renderStage();
    };

    stageEl.querySelector("#wm-size-sel").onchange = (e) => {
      currentPairs = Number(e.target.value) || 6;
      if (initRound()) renderStage();
    };

    const rateSel = stageEl.querySelector("#wm-rate-sel");
    if (rateSel) {
      rateSel.onchange = () => {
        const nextR = Number(rateSel.value) || 1.1;
        setSessionRate(nextR);
        window.showToast?.(`聽音配對語速已調整為 ${formatRateLabel(nextR)}`, "info");
      };
    }

    stageEl.querySelectorAll(".wm-card-btn").forEach((btn) => {
      btn.onclick = () => handleCardClick(btn.getAttribute("data-wm-cid"));
    });

    const restartBtn = stageEl.querySelector("#wm-restart-btn");
    if (restartBtn) restartBtn.onclick = () => { if (initRound()) renderStage(); };

    const doneMenu = stageEl.querySelector("#wm-done-menu");
    if (doneMenu) {
      doneMenu.onclick = () => {
        cleanupAll();
        stageEl.classList.add("hidden");
        menuEl.classList.remove("hidden");
      };
    }
    const doneNext = stageEl.querySelector("#wm-done-next");
    if (doneNext) doneNext.onclick = () => { if (initRound()) renderStage(); };
  };

  if (!initRound()) return;
  menuEl.classList.add("hidden");
  stageEl.classList.remove("hidden");
  renderStage();
}

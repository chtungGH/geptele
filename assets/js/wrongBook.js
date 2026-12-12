// assets/js/wrongBook.js
// 雲端雙池錯題記憶引擎（認讀 recognition／拼寫 spelling）＋ 考後訂正勾選彈窗 ＋ 個人錯題本管理與 A4 列印
// 僅記錄 _idKey、count 與 lastWrongAt，不將題目／例句原文寫入 localStorage

import { escapeHtml, renderSpeakBtnHtml } from "./firebaseConfig.js?v=20261212a";
import { renderWordDetailBtnHtml } from "./wordDetailModal.js?v=20261212a";
import { printWordListA4 } from "./printSheet.js?v=20261212a";
import { getWordText, getWordZh, getWordPos } from "./wordMastery.js?v=20261212a";

export const POOL_RECOGNITION = "recognition"; // 單字選擇、情境句子（認讀類）
export const POOL_SPELLING = "spelling";       // 克漏字填空（拼寫類）

const WRONG_BOOK_STORAGE_PREFIX = "boshen_wrong_book_";

function normalizePoolMap(rawPool) {
  const out = {};
  if (!rawPool || typeof rawPool !== "object") return out;
  Object.keys(rawPool).forEach((idKey) => {
    const item = rawPool[idKey];
    if (!item) return;
    if (typeof item === "number") {
      if (item > 0) out[idKey] = { count: item, lastWrongAt: 0 };
    } else if (typeof item === "object") {
      out[idKey] = {
        count: Math.max(1, Number(item.count || 1)),
        lastWrongAt: Number(item.lastWrongAt || 0)
      };
    }
  });
  return out;
}

export function createEmptyWrongBook() {
  return {
    [POOL_RECOGNITION]: {},
    [POOL_SPELLING]: {}
  };
}

function normalizeWrongBook(raw) {
  return {
    [POOL_RECOGNITION]: normalizePoolMap(raw?.[POOL_RECOGNITION]),
    [POOL_SPELLING]: normalizePoolMap(raw?.[POOL_SPELLING])
  };
}

function isLocalOnlyUser(uid) {
  return !uid || uid === "GUEST" || uid === "50TEST";
}

export function getCachedWrongBook(uid) {
  if (!uid) return createEmptyWrongBook();
  try {
    const raw = localStorage.getItem(`${WRONG_BOOK_STORAGE_PREFIX}${uid}`);
    if (!raw) return createEmptyWrongBook();
    return normalizeWrongBook(JSON.parse(raw));
  } catch {
    return createEmptyWrongBook();
  }
}

export function saveCachedWrongBook(uid, wrongBook) {
  if (!uid) return;
  try {
    localStorage.setItem(`${WRONG_BOOK_STORAGE_PREFIX}${uid}`, JSON.stringify(normalizeWrongBook(wrongBook)));
  } catch (err) {
    console.warn("[WrongBook] localStorage write failed:", err);
  }
}

export async function loadWrongBook(uid, db) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  let book = getCachedWrongBook(cleanUid);

  if (!db || isLocalOnlyUser(cleanUid)) {
    return book;
  }

  let remoteRaw = null;
  try {
    const snap = await db.ref(`users/${cleanUid}/wrongBook`).once("value");
    if (snap.exists()) remoteRaw = snap.val();
  } catch {}

  if (remoteRaw === null) {
    try {
      const licSnap = await db.ref(`licenses/${cleanUid}/wrongBook`).once("value");
      if (licSnap.exists()) remoteRaw = licSnap.val();
    } catch {}
  }

  if (remoteRaw !== null) {
    book = normalizeWrongBook(remoteRaw);
    saveCachedWrongBook(cleanUid, book);
  }

  return book;
}

async function writePoolPatch(uid, db, pool, patch) {
  if (!db || isLocalOnlyUser(uid) || !patch || Object.keys(patch).length === 0) return;
  await db.ref(`users/${uid}/wrongBook/${pool}`).update(patch).catch(() => {});
  await db.ref(`licenses/${uid}/wrongBook/${pool}`).update(patch).catch(() => {});
}

export async function recordWrongWord(uid, db, pool, idKey, wrongBook) {
  if (!idKey || !wrongBook) return;
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const targetPool = pool === POOL_SPELLING ? POOL_SPELLING : POOL_RECOGNITION;
  if (!wrongBook[targetPool]) wrongBook[targetPool] = {};

  const prev = wrongBook[targetPool][idKey];
  const nextEntry = {
    count: Math.max(1, Number(prev?.count || 0) + 1),
    lastWrongAt: Date.now()
  };
  wrongBook[targetPool][idKey] = nextEntry;
  saveCachedWrongBook(cleanUid, wrongBook);

  await writePoolPatch(cleanUid, db, targetPool, { [idKey]: nextEntry });
  return nextEntry;
}

export async function batchApplyWrongReview(uid, db, pool, reviewDecisions = [], wrongBook) {
  if (!Array.isArray(reviewDecisions) || reviewDecisions.length === 0 || !wrongBook) {
    return { removedCount: 0, keptCount: 0 };
  }

  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const targetPool = pool === POOL_SPELLING ? POOL_SPELLING : POOL_RECOGNITION;
  if (!wrongBook[targetPool]) wrongBook[targetPool] = {};

  const patch = {};
  let removedCount = 0;
  let keptCount = 0;
  const now = Date.now();

  reviewDecisions.forEach((d) => {
    if (!d?.idKey) return;
    if (d.removeFromWrongBook) {
      delete wrongBook[targetPool][d.idKey];
      patch[d.idKey] = null;
      removedCount++;
    } else {
      const prev = wrongBook[targetPool][d.idKey];
      const nextEntry = {
        count: d.isCorrect
          ? Math.max(1, Number(prev?.count || 1))
          : Math.max(1, Number(prev?.count || 0) + 1),
        lastWrongAt: d.isCorrect ? Number(prev?.lastWrongAt || now) : now
      };
      wrongBook[targetPool][d.idKey] = nextEntry;
      patch[d.idKey] = nextEntry;
      keptCount++;
    }
  });

  saveCachedWrongBook(cleanUid, wrongBook);
  await writePoolPatch(cleanUid, db, targetPool, patch);
  return { removedCount, keptCount };
}

export async function removeWordsFromAllWrongPools(uid, db, idKeys, wrongBook = null) {
  const keys = Array.isArray(idKeys) ? idKeys.filter(Boolean) : (idKeys ? [idKeys] : []);
  if (keys.length === 0) return;

  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const book = wrongBook || getCachedWrongBook(cleanUid);
  const recPatch = {};
  const spellPatch = {};

  keys.forEach((idKey) => {
    if (book[POOL_RECOGNITION]?.[idKey]) {
      delete book[POOL_RECOGNITION][idKey];
      recPatch[idKey] = null;
    }
    if (book[POOL_SPELLING]?.[idKey]) {
      delete book[POOL_SPELLING][idKey];
      spellPatch[idKey] = null;
    }
  });

  if (Object.keys(recPatch).length === 0 && Object.keys(spellPatch).length === 0) return;

  saveCachedWrongBook(cleanUid, book);
  await Promise.all([
    writePoolPatch(cleanUid, db, POOL_RECOGNITION, recPatch),
    writePoolPatch(cleanUid, db, POOL_SPELLING, spellPatch)
  ]);
}

export function getWrongPoolCount(wordList = [], wrongBook = null, pool = POOL_RECOGNITION) {
  const map = wrongBook?.[pool] || {};
  if (!Array.isArray(wordList) || wordList.length === 0) {
    return Object.keys(map).length;
  }
  let count = 0;
  for (const item of wordList) {
    if (item?._idKey && map[item._idKey]) count++;
  }
  return count;
}

export function getWrongPoolWords(wordList = [], wrongBook = null, pool = POOL_RECOGNITION, maxCount = 10) {
  const map = wrongBook?.[pool] || {};
  return wordList
    .filter((item) => item?._idKey && map[item._idKey])
    .map((item) => ({
      item,
      count: Number(map[item._idKey]?.count || 1),
      lastWrongAt: Number(map[item._idKey]?.lastWrongAt || 0),
      rand: Math.random()
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastWrongAt !== a.lastWrongAt) return b.lastWrongAt - a.lastWrongAt;
      return a.rand - b.rand;
    })
    .slice(0, maxCount)
    .map((entry) => entry.item);
}

/**
 * 考後錯題訂正整理彈窗（含英文發音按鈕）
 */
export function showWrongReviewModal({ poolLabel = "錯題複習", items = [] } = {}) {
  const existing = document.getElementById("wrong-review-modal");
  if (existing) existing.remove();
  if (!Array.isArray(items) || items.length === 0) return Promise.resolve([]);

  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.id = "wrong-review-modal";
    modal.className = "fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");

    const rowsHtml = items.map((item, idx) => {
      const checkedAttr = item.isCorrect ? "checked" : "";
      return `
        <div class="wrong-review-row flex items-center justify-between gap-3 p-3 rounded-xl border transition ${
          item.isCorrect
            ? "bg-emerald-50/75 border-emerald-200"
            : "bg-rose-50/75 border-rose-200"
        }">
          <label class="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
            <input type="checkbox" class="wrong-review-cb w-4 h-4 accent-emerald-600 shrink-0 cursor-pointer" data-index="${idx}" ${checkedAttr} />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-black text-sm text-indigoInk">${escapeHtml(item.word)}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-black border ${
                  item.isCorrect
                    ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                    : "bg-rose-100 text-cinnabar border-rose-300"
                }">
                  ${item.isCorrect ? "本次答對" : "本次答錯"}
                </span>
              </div>
              ${item.zh ? `<div class="text-xs text-mutedText truncate mt-0.5">${escapeHtml(item.zh)}</div>` : ""}
            </div>
          </label>
          <div class="flex items-center gap-1.5 shrink-0">
            ${renderSpeakBtnHtml(item.word, { size: "xs", title: `朗讀 ${item.word}` })}
            ${renderWordDetailBtnHtml(item.idKey, { word: item.word, label: "詳解", size: "xs" })}
            <span class="wrong-review-state text-[11px] font-black ${item.isCorrect ? "text-jade" : "text-cinnabar"}">
              ${item.isCorrect ? "移出錯題庫" : "保留複習"}
            </span>
          </div>
        </div>
      `;
    }).join("");

    modal.innerHTML = `
      <div class="bg-[#FFFFFF] w-full max-w-xl my-auto rounded-3xl border-2 border-[#CFD9E7] p-5 sm:p-6 space-y-4 shadow-2xl animate-fade-in">
        <div class="pb-3 border-b border-[#E9EFF6]">
          <span class="seal-stamp text-[11px] px-2.5 py-0.5">${escapeHtml(poolLabel)}</span>
          <h3 class="font-serif text-lg font-black text-indigoInk mt-1.5">
            本輪錯題訂正整理（共 ${items.length} 題）
          </h3>
          <p class="text-xs text-mutedText mt-0.5">
            勾選要「移出錯題庫」的單字（答對已預設勾選、答錯預設保留，可自由調整）
          </p>
        </div>

        <div class="flex items-center justify-between gap-2 flex-wrap text-xs">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button type="button" id="wr-select-correct-btn" class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold border border-emerald-200 cursor-pointer">僅勾答對</button>
            <button type="button" id="wr-select-all-btn" class="px-2.5 py-1 rounded-lg bg-paperDark hover:bg-stone-200 text-indigoInk font-bold border border-[#CFD9E7] cursor-pointer">全部移出</button>
            <button type="button" id="wr-select-none-btn" class="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold border border-amber-200 cursor-pointer">全部保留</button>
          </div>
          <span id="wr-summary-text" class="font-bold text-indigoInk font-mono"></span>
        </div>

        <div class="space-y-2 max-h-[46vh] overflow-y-auto pr-1">${rowsHtml}</div>

        <div class="pt-3 border-t border-[#E9EFF6] flex justify-end">
          <button type="button" id="wr-confirm-btn" class="w-full sm:w-auto px-6 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
            確認調整並完成結算 →
          </button>
        </div>
      </div>
    `;

    const checkboxes = Array.from(modal.querySelectorAll(".wrong-review-cb"));
    const summaryEl = modal.querySelector("#wr-summary-text");

    const refreshCounts = () => {
      let removeCnt = 0;
      checkboxes.forEach((cb) => {
        const row = cb.closest(".wrong-review-row");
        const stateEl = row?.querySelector(".wrong-review-state");
        if (cb.checked) {
          removeCnt++;
          if (stateEl) {
            stateEl.textContent = "移出錯題庫";
            stateEl.className = "wrong-review-state text-[11px] font-black text-jade";
          }
        } else if (stateEl) {
          stateEl.textContent = "保留複習";
          stateEl.className = "wrong-review-state text-[11px] font-black text-cinnabar";
        }
      });
      if (summaryEl) summaryEl.textContent = `移出 ${removeCnt} 題｜保留 ${items.length - removeCnt} 題`;
    };

    checkboxes.forEach((cb) => { cb.onchange = refreshCounts; });
    modal.querySelector("#wr-select-correct-btn").onclick = () => {
      checkboxes.forEach((cb, i) => { cb.checked = Boolean(items[i]?.isCorrect); });
      refreshCounts();
    };
    modal.querySelector("#wr-select-all-btn").onclick = () => {
      checkboxes.forEach((cb) => { cb.checked = true; });
      refreshCounts();
    };
    modal.querySelector("#wr-select-none-btn").onclick = () => {
      checkboxes.forEach((cb) => { cb.checked = false; });
      refreshCounts();
    };
    modal.querySelector("#wr-confirm-btn").onclick = () => {
      const decisions = items.map((item, i) => ({
        idKey: item.idKey,
        isCorrect: Boolean(item.isCorrect),
        removeFromWrongBook: Boolean(checkboxes[i]?.checked)
      }));
      modal.remove();
      resolve(decisions);
    };

    refreshCounts();
    document.body.appendChild(modal);
  });
}

/**
 * 個人資料頁／首頁開啟「我的錯題本管理與 A4 列印」彈窗
 */
export function openWrongBookModal({ uid, db, wordList = [], wrongBook, onChange = null } = {}) {
  const existing = document.getElementById("gept-wrong-book-manager");
  if (existing) existing.remove();

  const byId = new Map((wordList || []).map((w) => [w._idKey, w]));
  let activeTab = POOL_RECOGNITION;

  const modal = document.createElement("div");
  modal.id = "gept-wrong-book-manager";
  modal.className = "fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto";

  const renderContent = () => {
    const recIds = Object.keys(wrongBook?.[POOL_RECOGNITION] || {});
    const spellIds = Object.keys(wrongBook?.[POOL_SPELLING] || {});
    const currentPoolMap = wrongBook?.[activeTab] || {};
    const entries = Object.entries(currentPoolMap)
      .map(([idKey, meta]) => ({
        idKey,
        meta,
        item: byId.get(idKey) || null
      }))
      .sort((a, b) => (Number(b.meta?.count || 0) - Number(a.meta?.count || 0)) || (Number(b.meta?.lastWrongAt || 0) - Number(a.meta?.lastWrongAt || 0)));

    modal.innerHTML = `
      <div class="bg-[#FFFFFF] w-full max-w-2xl my-auto rounded-3xl border-2 border-[#CFD9E7] p-5 sm:p-6 space-y-4 shadow-2xl animate-fade-in" onclick="event.stopPropagation()">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-[#E9EFF6]">
          <div>
            <span class="seal-stamp text-[11px] px-2.5 py-0.5">錯題管理本</span>
            <h3 class="font-serif text-xl font-black text-indigoInk mt-1">我的 GEPT 單字錯題本</h3>
            <p class="text-xs text-mutedText mt-0.5">點擊喇叭可即時聽英文發音，或一鍵列印 A4 純單字紙本檢核表</p>
          </div>
          <button type="button" id="wbm-close" class="w-9 h-9 rounded-full bg-paperDark hover:bg-stone-200 text-indigoInk flex items-center justify-center cursor-pointer">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <button type="button" id="wbm-tab-rec" class="px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition ${
              activeTab === POOL_RECOGNITION ? "bg-indigoInk text-white shadow-sm" : "bg-paperDark text-mutedText hover:text-indigoInk"
            }">
              <i class="fa-solid fa-eye mr-1"></i>認讀錯題（${recIds.length}）
            </button>
            <button type="button" id="wbm-tab-spell" class="px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition ${
              activeTab === POOL_SPELLING ? "bg-indigoInk text-white shadow-sm" : "bg-paperDark text-mutedText hover:text-indigoInk"
            }">
              <i class="fa-solid fa-pen-nib mr-1"></i>拼寫錯題（${spellIds.length}）
            </button>
          </div>

          <button type="button" id="wbm-print-btn" class="px-3.5 py-2 rounded-xl bg-jade hover:bg-emerald-700 text-white text-xs font-black shadow-sm cursor-pointer">
            <i class="fa-solid fa-print mr-1"></i>列印 A4 純單字表
          </button>
        </div>

        <div class="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
          ${entries.length === 0 ? `
            <div class="text-center py-10 text-mutedText text-sm font-bold bg-paperDark/50 rounded-2xl border border-dashed border-[#CFD9E7]">
              目前此分類沒有待複習錯題，太棒了！
            </div>
          ` : entries.map(({ idKey, meta, item }) => {
            const word = item ? getWordText(item) : idKey;
            const zh = item ? getWordZh(item) : "";
            const pos = item ? getWordPos(item) : "";
            return `
              <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-[#D8E0EB]">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-black text-base text-indigoInk">${escapeHtml(word)}</span>
                    ${pos ? `<span class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-paperDark text-mutedText">${escapeHtml(pos)}</span>` : ""}
                    <span class="text-[11px] font-black px-2 py-0.5 rounded-full bg-rose-50 text-cinnabar border border-rose-200">錯 ${Number(meta?.count || 1)} 次</span>
                  </div>
                  ${zh ? `<div class="text-xs text-mutedText mt-0.5 truncate">${escapeHtml(zh)}</div>` : ""}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  ${renderSpeakBtnHtml(word, { size: "xs", title: `聽 ${word} 發音` })}
                  ${renderWordDetailBtnHtml(idKey, { word, label: "詳解", size: "xs" })}
                  <button type="button" data-remove-id="${escapeHtml(idKey)}" class="wbm-remove-btn px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-rose-50 text-mutedText hover:text-cinnabar text-xs font-bold border border-stone-200 cursor-pointer">
                    移出
                  </button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    modal.querySelector("#wbm-close").onclick = () => modal.remove();
    modal.querySelector("#wbm-tab-rec").onclick = () => { activeTab = POOL_RECOGNITION; renderContent(); };
    modal.querySelector("#wbm-tab-spell").onclick = () => { activeTab = POOL_SPELLING; renderContent(); };

    modal.querySelector("#wbm-print-btn").onclick = () => {
      const recItems = recIds.map((id) => {
        const it = byId.get(id);
        return { word: it ? getWordText(it) : id, pos: it ? getWordPos(it) : "", statusText: `錯 ${wrongBook[POOL_RECOGNITION][id]?.count || 1} 次` };
      });
      const spellItems = spellIds.map((id) => {
        const it = byId.get(id);
        return { word: it ? getWordText(it) : id, pos: it ? getWordPos(it) : "", statusText: `錯 ${wrongBook[POOL_SPELLING][id]?.count || 1} 次` };
      });
      if (recItems.length === 0 && spellItems.length === 0) {
        window.showToast?.("目前沒有可列印的錯題", "info");
        return;
      }
      printWordListA4({
        title: "我的 GEPT 錯題本・純單字清單",
        subtitle: "含認讀錯題與拼寫錯題（僅列印單字與詞性，方便親子口試或聽寫）",
        userId: uid,
        sections: [
          { heading: "認讀錯題（單字選擇／情境句子）", items: recItems },
          { heading: "拼寫錯題（克漏字填空）", items: spellItems }
        ]
      });
    };

    modal.querySelectorAll(".wbm-remove-btn").forEach((btn) => {
      btn.onclick = async () => {
        const idKey = btn.getAttribute("data-remove-id");
        if (!idKey) return;
        await batchApplyWrongReview(uid, db, activeTab, [{ idKey, isCorrect: true, removeFromWrongBook: true }], wrongBook);
        onChange?.();
        renderContent();
      };
    });
  };

  modal.onclick = () => modal.remove();
  renderContent();
  document.body.appendChild(modal);
}

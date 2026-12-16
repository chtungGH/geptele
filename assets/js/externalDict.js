// assets/js/externalDict.js?v=20261217a
// GEPT Oxford Club — 輕量英漢對照詞典（按需載入，用於擴充自訂題庫與 Boggle 單字中文查詢）

const EXTERNAL_DICT_URL = "./assets/data/en_zh_dict.json?v=20261217a";
export const EXTERNAL_WORD_PREFIX = "ext_";

let dictLoadPromise = null;
let dictMap = null; // { [lowerWord]: "pos. 中文釋義" }
let dictEntries = null; // [{ word, lower, pos, zh }]

export function makeExternalIdKey(word = "") {
  const clean = String(word || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean ? `${EXTERNAL_WORD_PREFIX}${clean}` : "";
}

export function isExternalIdKey(idKey = "") {
  return String(idKey || "").startsWith(EXTERNAL_WORD_PREFIX);
}

export function splitPosAndZh(rawTrans = "") {
  const s = String(rawTrans || "").trim();
  if (!s) return { pos: "", zh: "" };
  const m = s.match(/^([a-z]{1,6}\.)\s*(.+)$/i);
  if (m) {
    return { pos: m[1].trim(), zh: m[2].trim() };
  }
  return { pos: "", zh: s };
}

export async function loadExternalDict() {
  if (dictMap) return dictMap;
  if (dictLoadPromise) return dictLoadPromise;

  dictLoadPromise = (async () => {
    try {
      const resp = await fetch(EXTERNAL_DICT_URL, { cache: "force-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json && typeof json === "object") {
        dictMap = json;
        dictEntries = Object.entries(json).map(([lower, raw]) => {
          const { pos, zh } = splitPosAndZh(raw);
          return { word: lower, lower, pos, zh, raw };
        });
        return dictMap;
      }
    } catch (err) {
      console.warn("[ExternalDict] 載入擴充英漢詞典失敗:", err);
    }
    dictMap = {};
    dictEntries = [];
    return dictMap;
  })();

  return dictLoadPromise;
}

export function getLoadedExternalDict() {
  return dictMap;
}

function buildExtItem(word, rawTrans) {
  const cleanWord = String(word || "").trim();
  const { pos, zh } = splitPosAndZh(rawTrans);
  return {
    _idKey: makeExternalIdKey(cleanWord),
    word: cleanWord,
    zh: zh || rawTrans || "",
    pos,
    isExternal: true
  };
}

/**
 * 同步查詢已載入的擴充詞典（含簡單英文詞尾還原）
 */
export function lookupExternalWordSync(word = "") {
  if (!dictMap) return null;
  const w = String(word || "").trim().toLowerCase();
  if (!w) return null;
  if (dictMap[w]) return buildExtItem(w, dictMap[w]);

  // 簡易詞尾還原（複數 / 過去式 / 進行式）
  const stems = [];
  if (w.endsWith("ies") && w.length > 4) stems.push(w.slice(0, -3) + "y");
  if (w.endsWith("es") && w.length > 3) stems.push(w.slice(0, -2));
  if (w.endsWith("s") && w.length > 3) stems.push(w.slice(0, -1));
  if (w.endsWith("ied") && w.length > 4) stems.push(w.slice(0, -3) + "y");
  if (w.endsWith("ed") && w.length > 3) {
    stems.push(w.slice(0, -2));
    stems.push(w.slice(0, -1));
  }
  if (w.endsWith("ing") && w.length > 4) {
    stems.push(w.slice(0, -3));
    stems.push(w.slice(0, -3) + "e");
  }

  for (const st of stems) {
    if (dictMap[st]) {
      const base = buildExtItem(w, dictMap[st]);
      return base;
    }
  }
  return null;
}

export async function lookupExternalWordAsync(word = "") {
  await loadExternalDict();
  return lookupExternalWordSync(word);
}

/**
 * 搜尋擴充英漢詞典（排除已在 GEPT 主詞庫的單字）
 */
export function searchExternalWordsSync(query = "", geptLowerSet = new Set(), limit = 15) {
  if (!dictEntries || dictEntries.length === 0) return [];
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];

  const exact = [];
  const prefix = [];
  const contains = [];

  for (let i = 0; i < dictEntries.length; i++) {
    const e = dictEntries[i];
    if (geptLowerSet.has(e.lower)) continue;
    if (e.lower === q) {
      exact.push(e);
    } else if (e.lower.startsWith(q)) {
      if (prefix.length < limit) prefix.push(e);
    } else if (e.lower.includes(q) || e.zh.toLowerCase().includes(q)) {
      if (contains.length < limit) contains.push(e);
    }
    if (exact.length + prefix.length >= limit && contains.length >= limit) break;
  }

  return [...exact, ...prefix, ...contains]
    .slice(0, limit)
    .map((e) => ({
      _idKey: makeExternalIdKey(e.word),
      word: e.word,
      zh: e.zh || e.raw,
      pos: e.pos,
      isExternal: true
    }));
}

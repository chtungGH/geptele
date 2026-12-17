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

/**
 * 清理單字前後與尾端的句點、逗號等標點（例如 "support." -> "support"）
 */
export function cleanWordToken(raw = "") {
  return String(raw || "")
    .trim()
    .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "")
    .trim();
}

const IRREGULAR_VERBS = {
  am: "be", is: "be", are: "be", was: "be", were: "be", been: "be", being: "be",
  beat: "beat", beaten: "beat", became: "become", began: "begin", begun: "begin",
  bent: "bend", bet: "bet", bit: "bite", bitten: "bite", bled: "bleed",
  blew: "blow", blown: "blow", broke: "break", broken: "break", brought: "bring",
  built: "build", burnt: "burn", burned: "burn", bought: "buy", caught: "catch",
  chose: "choose", chosen: "choose", came: "come", cost: "cost", cut: "cut",
  dealt: "deal", dug: "dig", did: "do", done: "do", does: "do",
  drew: "draw", drawn: "draw", dreamt: "dream", dreamed: "dream",
  drank: "drink", drunk: "drink", drove: "drive", driven: "drive",
  ate: "eat", eaten: "eat", fell: "fall", fallen: "fall", fed: "feed",
  felt: "feel", fought: "fight", found: "find", flew: "fly", flown: "fly",
  forgot: "forget", forgotten: "forget", forgave: "forgive", forgiven: "forgive",
  froze: "freeze", frozen: "freeze", got: "get", gotten: "get", gave: "give", given: "give",
  went: "go", gone: "go", goes: "go", grew: "grow", grown: "grow",
  hung: "hang", had: "have", has: "have", heard: "hear", hid: "hide", hidden: "hide",
  hit: "hit", held: "hold", hurt: "hurt", kept: "keep", knelt: "kneel",
  knew: "know", known: "know", laid: "lay", led: "lead", leant: "lean",
  leapt: "leap", learnt: "learn", learned: "learn", left: "leave", lent: "lend",
  let: "let", lay: "lie", lain: "lie", lying: "lie", lit: "light", lost: "lose",
  made: "make", meant: "mean", met: "meet", paid: "pay", put: "put",
  quit: "quit", read: "read", rode: "ride", ridden: "ride", rang: "ring", rung: "ring",
  rose: "rise", risen: "rise", ran: "run", said: "say", saw: "see", seen: "see",
  sold: "sell", sent: "send", set: "set", shook: "shake", shaken: "shake",
  shone: "shine", shot: "shoot", showed: "show", shown: "show", shut: "shut",
  sang: "sing", sung: "sing", sank: "sink", sunk: "sink", sat: "sit",
  slept: "sleep", slid: "slide", smelt: "smell", smelled: "smell",
  spoke: "speak", spoken: "speak", spelt: "spell", spelled: "spell",
  spent: "spend", spilt: "spill", spilled: "spill", spun: "spin",
  spat: "spit", split: "split", spoilt: "spoil", spoiled: "spoil",
  spread: "spread", sprang: "spring", sprung: "spring", stood: "stand",
  stole: "steal", stolen: "steal", stuck: "stick", stung: "sting",
  stank: "stink", stunk: "stink", struck: "strike", swore: "swear", sworn: "swear",
  swept: "sweep", swam: "swim", swum: "swim", swung: "swing",
  took: "take", taken: "take", taught: "teach", tore: "tear", torn: "tear",
  told: "tell", thought: "think", threw: "throw", thrown: "throw",
  understood: "understand", woke: "wake", woken: "wake", wore: "wear", worn: "wear",
  won: "win", wound: "wind", wrote: "write", written: "write"
};

/**
 * 取得英文單字的動詞三態／詞形變化原形候選清單（不含原字本身）
 */
export function getWordStemCandidates(rawWord = "") {
  const w = cleanWordToken(rawWord).toLowerCase();
  if (!w || w.length < 2) return [];
  const out = [];
  const add = (cand) => {
    if (cand && cand.length >= 2 && cand !== w && !out.includes(cand)) out.push(cand);
  };

  if (IRREGULAR_VERBS[w]) add(IRREGULAR_VERBS[w]);

  // 進行式 -ing
  if (w.endsWith("ying") && w.length > 4) add(w.slice(0, -4) + "ie");
  if (w.endsWith("ing") && w.length > 4) {
    const base = w.slice(0, -3);
    add(base);
    add(base + "e");
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      add(base.slice(0, -1)); // running -> run, sitting -> sit
    }
  }

  // 過去式 / 過去分詞 -ed
  if (w.endsWith("ied") && w.length > 4) add(w.slice(0, -3) + "y");
  if (w.endsWith("ed") && w.length > 3) {
    const base2 = w.slice(0, -2);
    const base1 = w.slice(0, -1);
    add(base2);
    add(base1);
    if (base2.length >= 2 && base2[base2.length - 1] === base2[base2.length - 2]) {
      add(base2.slice(0, -1)); // stopped -> stop, planned -> plan
    }
  }

  // 第三人稱單數 / 複數 -s / -es / -ies
  if (w.endsWith("ies") && w.length > 4) add(w.slice(0, -3) + "y");
  if (w.endsWith("es") && w.length > 3) add(w.slice(0, -2));
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) add(w.slice(0, -1));

  return out;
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
 * 同步查詢已載入的擴充詞典（先清理句點，再含動詞三態與詞尾還原為原形）
 */
export function lookupExternalWordSync(word = "") {
  if (!dictMap) return null;
  const w = cleanWordToken(word).toLowerCase();
  if (!w) return null;
  if (dictMap[w]) return buildExtItem(w, dictMap[w]);

  const stems = getWordStemCandidates(w);
  for (const st of stems) {
    if (dictMap[st]) {
      return { ...buildExtItem(st, dictMap[st]), matchedFrom: w };
    }
  }
  return null;
}

export async function lookupExternalWordAsync(word = "") {
  await loadExternalDict();
  return lookupExternalWordSync(word);
}

/**
 * 搜尋擴充英漢詞典（排除已在 GEPT 主詞庫的單字；清理句點並支援三態原形優先）
 */
export function searchExternalWordsSync(query = "", geptLowerSet = new Set(), limit = 15) {
  if (!dictEntries || dictEntries.length === 0) return [];
  const rawQ = String(query || "").trim().toLowerCase();
  const q = cleanWordToken(rawQ) || rawQ;
  if (!q) return [];

  const stemSet = new Set(getWordStemCandidates(q));
  const exact = [];
  const stemHits = [];
  const prefix = [];
  const contains = [];

  for (let i = 0; i < dictEntries.length; i++) {
    const e = dictEntries[i];
    if (geptLowerSet.has(e.lower)) continue;
    if (e.lower === q) {
      exact.push(e);
    } else if (stemSet.has(e.lower)) {
      stemHits.push(e);
    } else if (e.lower.startsWith(q)) {
      if (prefix.length < limit) prefix.push(e);
    } else if (e.lower.includes(q) || e.zh.toLowerCase().includes(q)) {
      if (contains.length < limit) contains.push(e);
    }
    if (exact.length + stemHits.length + prefix.length >= limit && contains.length >= limit) break;
  }

  return [...exact, ...stemHits, ...prefix, ...contains]
    .slice(0, limit)
    .map((e) => ({
      _idKey: makeExternalIdKey(e.word),
      word: e.word,
      zh: e.zh || e.raw,
      pos: e.pos,
      isExternal: true
    }));
}

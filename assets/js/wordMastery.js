// assets/js/wordMastery.js?v=20261210d
// 玩轉 GEPT 英檢學院 — 多水庫獨立熟練引擎（大水庫：全系統單字庫 ＋ 小水庫：最多 10 組自訂個人題庫）
// - 每個水庫各自獨立儲存熟練次數、熟練庫（999）、熟練門檻（1～20 次）與獨立重置
// - 100% 向下相容舊版 wordMastery / wordMasteryConfig（自動無痛升級為第 1 組預設小水庫）
// - 維持純記憶體單字庫與限量 LRU 例句快取（不將題庫／例句明文寫入磁碟）

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { cleanWordToken, getWordStemCandidates } from "./externalDict.js?v=20261217d";

export const DEFAULT_MASTERY_THRESHOLD = 5;
export const MIN_MASTERY_THRESHOLD = 1;
export const MAX_MASTERY_THRESHOLD = 20;

// 999 代表已納入該水庫的「熟練庫（不再出題）」
export const MANUAL_EXCLUDE_CODE = 999;
export const MASTERED_BANK_CODE = 999;

export const SYSTEM_LIBRARY_ID = "system";
export const SYSTEM_LIBRARY_NAME = "全系統題庫";
export const DEFAULT_BATCH_ID = "batch_default";
export const DEFAULT_CUSTOM_LIBRARY_NAME = "預設自訂題庫";

export const MAX_BATCH_GROUPS = 20;
export const MAX_ITEMS_PER_BATCH = 100;
export const DEFAULT_FILL_SIZE = 30;
export const MIN_FILL_SIZE = 10;
export const MAX_FILL_SIZE = 100;

// 舊常數相容
export const DEFAULT_BATCH_ENABLED = true;
export const DEFAULT_BATCH_SIZE = 20;
export const MIN_BATCH_SIZE = 5;
export const MAX_BATCH_SIZE = 100;

const MASTERY_STORAGE_PREFIX = "boshen_word_mastery_";
const MASTERY_LIBS_STORAGE_PREFIX = "boshen_word_mastery_libs_";
const CONFIG_STORAGE_PREFIX = "boshen_word_mastery_cfg_";
const MAX_SENTENCE_CACHE_SIZE = 80;

// 純模組私有記憶體快取（不寫 localStorage，不掛 window）
let cachedFullWordBankPromise = null;
let cachedFullWordBankList = null;
let cachedTrialWordBankPromise = null;
let cachedTrialWordBankList = null;
const sentenceLruCache = new Map();

const SESSION_STATE_SYM = Symbol.for("gept.sessionMasteryStateByUid");
const LAST_SIG_SYM = Symbol.for("gept.lastSavedConfigSigByUid");
const sessionMasteryStateByUid = globalThis[SESSION_STATE_SYM] || (globalThis[SESSION_STATE_SYM] = new Map());
const lastSavedConfigSigByUid = globalThis[LAST_SIG_SYM] || (globalThis[LAST_SIG_SYM] = new Map());

function configSignature(cfg) {
  if (!cfg || typeof cfg !== "object") return "";
  const { updatedAt, ...rest } = cfg;
  try {
    return JSON.stringify(rest);
  } catch {
    return "";
  }
}

export function getLocalTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function sanitizeThreshold(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || Number.isNaN(n)) return DEFAULT_MASTERY_THRESHOLD;
  return Math.min(MAX_MASTERY_THRESHOLD, Math.max(MIN_MASTERY_THRESHOLD, n));
}

export function sanitizeFillSize(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || Number.isNaN(n)) return DEFAULT_FILL_SIZE;
  return Math.min(MAX_FILL_SIZE, Math.max(MIN_FILL_SIZE, n));
}

export function sanitizeBatchSize(val) {
  return sanitizeFillSize(val);
}

function isLocalOnlyUser(uid) {
  return !uid || uid === "GUEST" || uid === "50TEST";
}

function normalizeStringArray(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : (typeof raw === "object" ? Object.values(raw) : []);
  const seen = new Set();
  const out = [];
  list.forEach((v) => {
    const s = String(v || "").trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  });
  return out;
}

export function getWordText(item) {
  return String(item?.word ?? item?.單字 ?? "").trim();
}

export function getWordZh(item) {
  return String(item?.zh ?? item?.中文解釋 ?? "").trim();
}

export function getWordPos(item) {
  return String(item?.pos ?? item?.詞性 ?? "").trim();
}

function normalizeBatchGroup(
  raw,
  fallbackIdx = 0,
  fallbackThreshold = DEFAULT_MASTERY_THRESHOLD,
  fallbackFillSize = DEFAULT_FILL_SIZE
) {
  const id = String(raw?.id || (fallbackIdx === 0 ? DEFAULT_BATCH_ID : `batch_${Date.now()}_${fallbackIdx}`)).trim();
  let rawName = String(raw?.name || "").trim().slice(0, 24);
  if (!rawName || (fallbackIdx === 0 && (rawName === "預設批次庫" || rawName === "預設小水庫"))) {
    rawName = fallbackIdx === 0 ? DEFAULT_CUSTOM_LIBRARY_NAME : `自訂題庫 ${fallbackIdx + 1}`;
  }
  const ids = normalizeStringArray(raw?.ids).slice(0, MAX_ITEMS_PER_BATCH);
  const threshold = sanitizeThreshold(raw?.threshold !== undefined ? raw.threshold : fallbackThreshold);
  const autoRefill = raw?.autoRefill !== undefined ? Boolean(raw.autoRefill) : (fallbackIdx === 0);
  const fillSize = sanitizeFillSize(raw?.fillSize !== undefined ? raw.fillSize : fallbackFillSize);
  return {
    id,
    name: rawName,
    threshold,
    autoRefill,
    fillSize,
    ids
  };
}

export function createDefaultWordMasteryConfig() {
  return {
    version: 2,
    systemThreshold: DEFAULT_MASTERY_THRESHOLD,
    selectedQuizLibraryId: SYSTEM_LIBRARY_ID,
    activeBatchId: DEFAULT_BATCH_ID,
    batches: [
      {
        id: DEFAULT_BATCH_ID,
        name: DEFAULT_CUSTOM_LIBRARY_NAME,
        threshold: DEFAULT_MASTERY_THRESHOLD,
        autoRefill: true,
        fillSize: DEFAULT_FILL_SIZE,
        ids: []
      }
    ],
    // 向下相容欄位
    threshold: DEFAULT_MASTERY_THRESHOLD,
    batchEnabled: false,
    batchSize: DEFAULT_FILL_SIZE,
    activeBatchIds: [],
    dailyCreditDate: getLocalTodayStr(),
    dailyCreditedIds: {},
    updatedAt: 0
  };
}

export function normalizeWordMasteryConfig(raw) {
  const today = getLocalTodayStr();
  const legacyThreshold = sanitizeThreshold(raw?.systemThreshold ?? raw?.threshold);
  const legacyFillSize = sanitizeFillSize(raw?.batchSize ?? DEFAULT_FILL_SIZE);
  const systemThreshold = legacyThreshold;

  let rawBatches = [];
  if (Array.isArray(raw?.batches)) {
    rawBatches = raw.batches;
  } else if (raw?.batches && typeof raw.batches === "object") {
    rawBatches = Object.values(raw.batches);
  }

  let batches = [];
  if (rawBatches.length > 0) {
    const seenIds = new Set();
    rawBatches.forEach((b, idx) => {
      const norm = normalizeBatchGroup(b, idx, legacyThreshold, legacyFillSize);
      if (!seenIds.has(norm.id) && batches.length < MAX_BATCH_GROUPS) {
        seenIds.add(norm.id);
        batches.push(norm);
      }
    });
  } else {
    // 舊版單一批次設定無痛升級為第 1 組「預設小水庫」
    batches = [
      {
        id: DEFAULT_BATCH_ID,
        name: DEFAULT_CUSTOM_LIBRARY_NAME,
        threshold: legacyThreshold,
        autoRefill: true,
        fillSize: legacyFillSize,
        ids: normalizeStringArray(raw?.activeBatchIds).slice(0, MAX_ITEMS_PER_BATCH)
      }
    ];
  }

  if (batches.length === 0) {
    batches = [
      {
        id: DEFAULT_BATCH_ID,
        name: DEFAULT_CUSTOM_LIBRARY_NAME,
        threshold: systemThreshold,
        autoRefill: true,
        fillSize: DEFAULT_FILL_SIZE,
        ids: []
      }
    ];
  }

  const reqActiveId = String(raw?.activeBatchId || "").trim();
  const activeBatch = batches.find((b) => b.id === reqActiveId) || batches[0];

  const reqQuizLibId = String(raw?.selectedQuizLibraryId || "").trim();
  let selectedQuizLibraryId = SYSTEM_LIBRARY_ID;
  if (reqQuizLibId && reqQuizLibId !== SYSTEM_LIBRARY_ID) {
    if (batches.some((b) => b.id === reqQuizLibId)) {
      selectedQuizLibraryId = reqQuizLibId;
    }
  } else if (!reqQuizLibId && raw?.version !== 2 && raw?.batchEnabled && activeBatch.ids.length > 0) {
    selectedQuizLibraryId = activeBatch.id;
  }

  const rawDate = String(raw?.dailyCreditDate || "").trim();
  const isSameDay = rawDate === today;
  const rawCredited = isSameDay && raw?.dailyCreditedIds && typeof raw.dailyCreditedIds === "object"
    ? raw.dailyCreditedIds
    : {};
  const cleanCredited = {};
  Object.keys(rawCredited).forEach((k) => {
    if (rawCredited[k]) cleanCredited[k] = true;
  });

  const cleanCustomWords = {};
  if (raw?.customWords && typeof raw.customWords === "object") {
    Object.entries(raw.customWords).forEach(([k, v]) => {
      if (!v || typeof v !== "object") return;
      const idKey = String(v._idKey || k || "").trim();
      const word = String(v.word || "").trim();
      if (!idKey || !word) return;
      cleanCustomWords[idKey] = {
        _idKey: idKey,
        word,
        zh: String(v.zh || "").trim(),
        pos: String(v.pos || "").trim(),
        isExternal: true
      };
    });
  }

  return {
    version: 2,
    systemThreshold,
    selectedQuizLibraryId,
    activeBatchId: activeBatch.id,
    batches,
    customWords: cleanCustomWords,
    threshold: systemThreshold,
    batchEnabled: selectedQuizLibraryId !== SYSTEM_LIBRARY_ID,
    batchSize: activeBatch.fillSize,
    activeBatchIds: [...activeBatch.ids],
    dailyCreditDate: today,
    dailyCreditedIds: cleanCredited,
    updatedAt: Number(raw?.updatedAt || 0)
  };
}

export function getActiveBatch(config, batchId = null) {
  const cfg = normalizeWordMasteryConfig(config);
  const targetId = batchId || cfg.activeBatchId;
  return cfg.batches.find((b) => b.id === targetId) || cfg.batches[0];
}

export function isDefaultCustomBatch(config, batchId) {
  const cfg = normalizeWordMasteryConfig(config);
  return !batchId || batchId === cfg.batches[0]?.id || batchId === DEFAULT_BATCH_ID;
}

export function getLibraryMeta(config, libraryId = SYSTEM_LIBRARY_ID) {
  const cfg = normalizeWordMasteryConfig(config);
  if (!libraryId || libraryId === SYSTEM_LIBRARY_ID) {
    return {
      id: SYSTEM_LIBRARY_ID,
      name: SYSTEM_LIBRARY_NAME,
      isSystem: true,
      threshold: cfg.systemThreshold,
      ids: null
    };
  }
  const batch = cfg.batches.find((b) => b.id === libraryId);
  if (!batch) {
    return {
      id: SYSTEM_LIBRARY_ID,
      name: SYSTEM_LIBRARY_NAME,
      isSystem: true,
      threshold: cfg.systemThreshold,
      ids: null
    };
  }
  return {
    id: batch.id,
    name: batch.name,
    isSystem: false,
    threshold: sanitizeThreshold(batch.threshold),
    autoRefill: Boolean(batch.autoRefill),
    fillSize: sanitizeFillSize(batch.fillSize),
    ids: batch.ids
  };
}

export function getLibraryThreshold(config, libraryId = SYSTEM_LIBRARY_ID) {
  return getLibraryMeta(config, libraryId).threshold;
}

export function setLibraryThreshold(config, libraryId = SYSTEM_LIBRARY_ID, nextThreshold = DEFAULT_MASTERY_THRESHOLD) {
  const cfg = normalizeWordMasteryConfig(config);
  const cleanTh = sanitizeThreshold(nextThreshold);
  if (!libraryId || libraryId === SYSTEM_LIBRARY_ID) {
    return {
      ...cfg,
      systemThreshold: cleanTh,
      threshold: cleanTh
    };
  }
  const nextBatches = cfg.batches.map((b) => (b.id === libraryId ? { ...b, threshold: cleanTh } : b));
  return {
    ...cfg,
    batches: nextBatches
  };
}

export function isCreditedToday(config, idKey) {
  if (!config || !idKey) return false;
  return config.dailyCreditDate === getLocalTodayStr() && Boolean(config.dailyCreditedIds?.[idKey]);
}

export function isInMasteredBank(status) {
  return Number(status) === MASTERED_BANK_CODE;
}

export function isManualExcluded(status) {
  return isInMasteredBank(status);
}

export function getCorrectCount(status) {
  const n = Number(status) || 0;
  if (n === MASTERED_BANK_CODE) return MASTERED_BANK_CODE;
  return Math.max(0, n);
}

export function isReadyForMasteredBank(status, threshold = DEFAULT_MASTERY_THRESHOLD) {
  const n = Number(status) || 0;
  return n >= sanitizeThreshold(threshold) && n < MASTERED_BANK_CODE;
}

export function isAutoMastered(status, threshold = DEFAULT_MASTERY_THRESHOLD) {
  return isReadyForMasteredBank(status, threshold);
}

export function isWordExcluded(status, threshold = DEFAULT_MASTERY_THRESHOLD) {
  // v2：只有正式進入熟練庫 (999) 才排除出題；未確認移入熟練庫者仍可練習
  return isInMasteredBank(status);
}

export function isUltraBasicWord(item) {
  const raw = getWordText(item);
  if (!raw) return false;
  if (raw.includes(".")) return true;
  const lettersOnly = raw.replace(/[^a-zA-Z]/g, "");
  if (lettersOnly.length <= 2 && raw.length <= 3) return true;
  return false;
}

function isMasteryByLibraryContainer(obj) {
  return Boolean(
    obj &&
    typeof obj === "object" &&
    obj[SYSTEM_LIBRARY_ID] &&
    typeof obj[SYSTEM_LIBRARY_ID] === "object"
  );
}

export function getLibraryMasteryMap(masteryOrByLib, libraryId = SYSTEM_LIBRARY_ID) {
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  if (!masteryOrByLib || typeof masteryOrByLib !== "object") return {};
  if (isMasteryByLibraryContainer(masteryOrByLib)) {
    if (!masteryOrByLib[libId] || typeof masteryOrByLib[libId] !== "object") {
      masteryOrByLib[libId] = {};
    }
    return masteryOrByLib[libId];
  }
  return masteryOrByLib;
}

export function getCachedMastery(uid) {
  if (!uid) return {};
  try {
    const raw = localStorage.getItem(`${MASTERY_STORAGE_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCachedMastery(uid, masteryMap) {
  if (!uid) return;
  try {
    localStorage.setItem(`${MASTERY_STORAGE_PREFIX}${uid}`, JSON.stringify(masteryMap || {}));
  } catch {}
}

function getCachedCustomLibrariesMastery(uid) {
  if (!uid) return {};
  try {
    const raw = localStorage.getItem(`${MASTERY_LIBS_STORAGE_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveCachedCustomLibrariesMastery(uid, libsMap) {
  if (!uid) return;
  try {
    localStorage.setItem(`${MASTERY_LIBS_STORAGE_PREFIX}${uid}`, JSON.stringify(libsMap || {}));
  } catch {}
}

function persistLibraryLocalCache(uid, masteryByLibrary, libId) {
  if (!uid || !masteryByLibrary) return;
  if (libId === SYSTEM_LIBRARY_ID) {
    saveCachedMastery(uid, masteryByLibrary[SYSTEM_LIBRARY_ID] || {});
  } else {
    const customOnly = {};
    Object.keys(masteryByLibrary).forEach((k) => {
      if (k !== SYSTEM_LIBRARY_ID && masteryByLibrary[k] && typeof masteryByLibrary[k] === "object") {
        customOnly[k] = masteryByLibrary[k];
      }
    });
    saveCachedCustomLibrariesMastery(uid, customOnly);
  }
}

export function getCachedConfig(uid) {
  if (!uid) return createDefaultWordMasteryConfig();
  try {
    const raw = localStorage.getItem(`${CONFIG_STORAGE_PREFIX}${uid}`);
    if (!raw) return createDefaultWordMasteryConfig();
    return normalizeWordMasteryConfig(JSON.parse(raw));
  } catch {
    return createDefaultWordMasteryConfig();
  }
}

export function saveCachedConfig(uid, config) {
  if (!uid) return;
  const normalized = normalizeWordMasteryConfig(config);
  try {
    localStorage.setItem(`${CONFIG_STORAGE_PREFIX}${uid}`, JSON.stringify(normalized));
  } catch {}
}

export function getCachedThreshold(uid) {
  return getCachedConfig(uid).systemThreshold;
}

export function saveCachedThreshold(uid, threshold) {
  const cur = getCachedConfig(uid);
  saveCachedConfig(uid, setLibraryThreshold(cur, SYSTEM_LIBRARY_ID, threshold));
}

async function writeLibraryMasteryPatch(uid, db, libraryId, patch) {
  if (!db || isLocalOnlyUser(uid) || !patch || Object.keys(patch).length === 0) return;
  const isSys = !libraryId || libraryId === SYSTEM_LIBRARY_ID;
  const primaryPath = isSys
    ? `${DB_PATHS.USERS}/${uid}/wordMastery`
    : `${DB_PATHS.USERS}/${uid}/wordMasteryByLib/${libraryId}`;

  await db.ref(primaryPath).update(patch).catch(() => {});
  if (isSys) {
    await db.ref(`${DB_PATHS.LICENSES}/${uid}/wordMastery`).update(patch).catch(() => {});
  }
}

/**
 * 載入指定帳號的多水庫熟練紀錄與設定（大水庫 + 最多 10 組小水庫）
 */
export async function loadWordMasteryState(uid, db = getFirebaseDb(), { forceRemote = false } = {}) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();

  if (!forceRemote && sessionMasteryStateByUid.has(cleanUid)) {
    const cached = sessionMasteryStateByUid.get(cleanUid);
    return {
      masteryMap: cached.masteryByLibrary[SYSTEM_LIBRARY_ID],
      masteryByLibrary: cached.masteryByLibrary,
      config: cached.config,
      threshold: cached.config.systemThreshold
    };
  }

  const localSys = getCachedMastery(cleanUid);
  const localLibs = getCachedCustomLibrariesMastery(cleanUid);
  let config = getCachedConfig(cleanUid);
  const masteryByLibrary = {
    [SYSTEM_LIBRARY_ID]: { ...localSys },
    ...Object.fromEntries(
      Object.entries(localLibs).map(([k, v]) => [k, (v && typeof v === "object") ? { ...v } : {}])
    )
  };

  if (db && !isLocalOnlyUser(cleanUid)) {
    try {
      const [sysSnap, libsSnap, cfgSnap] = await Promise.all([
        db.ref(`${DB_PATHS.USERS}/${cleanUid}/wordMastery`).once("value").catch(() => null),
        db.ref(`${DB_PATHS.USERS}/${cleanUid}/wordMasteryByLib`).once("value").catch(() => null),
        db.ref(`${DB_PATHS.USERS}/${cleanUid}/wordMasteryConfig`).once("value").catch(() => null)
      ]);

      let remoteSys = sysSnap?.exists?.() ? (sysSnap.val() || {}) : null;
      let remoteCfg = cfgSnap?.exists?.() ? (cfgSnap.val() || {}) : null;
      const remoteLibs = libsSnap?.exists?.() ? (libsSnap.val() || {}) : null;

      // 向下相容舊版 licenses/{uid} 路徑
      if (remoteSys === null || remoteCfg === null) {
        const [lmSnap, lcSnap] = await Promise.all([
          remoteSys === null ? db.ref(`${DB_PATHS.LICENSES}/${cleanUid}/wordMastery`).once("value").catch(() => null) : Promise.resolve(null),
          remoteCfg === null ? db.ref(`${DB_PATHS.LICENSES}/${cleanUid}/wordMasteryConfig`).once("value").catch(() => null) : Promise.resolve(null)
        ]);
        if (lmSnap?.exists?.()) remoteSys = lmSnap.val() || {};
        if (lcSnap?.exists?.()) remoteCfg = lcSnap.val() || {};
      }

      if (remoteSys !== null) {
        masteryByLibrary[SYSTEM_LIBRARY_ID] = { ...remoteSys };
        saveCachedMastery(cleanUid, masteryByLibrary[SYSTEM_LIBRARY_ID]);
      }

      if (remoteLibs !== null && typeof remoteLibs === "object") {
        const cleanRemoteLibs = {};
        Object.keys(remoteLibs).forEach((libId) => {
          if (libId !== SYSTEM_LIBRARY_ID && remoteLibs[libId] && typeof remoteLibs[libId] === "object") {
            masteryByLibrary[libId] = { ...remoteLibs[libId] };
            cleanRemoteLibs[libId] = masteryByLibrary[libId];
          }
        });
        saveCachedCustomLibrariesMastery(cleanUid, cleanRemoteLibs);
      }

      if (remoteCfg !== null) {
        config = normalizeWordMasteryConfig(remoteCfg);
        saveCachedConfig(cleanUid, config);
        lastSavedConfigSigByUid.set(cleanUid, configSignature(config));
      }
    } catch (err) {
      console.warn("[WordMastery] 讀取雲端熟練狀態失敗，使用本機快取:", err);
    }
  }

  // 確保每個小水庫都有對應 map 鍵
  config.batches.forEach((b) => {
    if (!masteryByLibrary[b.id] || typeof masteryByLibrary[b.id] !== "object") {
      masteryByLibrary[b.id] = {};
    }
  });

  sessionMasteryStateByUid.set(cleanUid, { masteryByLibrary, config });

  return {
    masteryMap: masteryByLibrary[SYSTEM_LIBRARY_ID],
    masteryByLibrary,
    config,
    threshold: config.systemThreshold
  };
}

export async function saveMasteryConfig(uid, db, nextConfig) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const normalized = normalizeWordMasteryConfig({ ...nextConfig, version: 2, updatedAt: Date.now() });
  const sig = configSignature(normalized);
  const unchanged = sig && lastSavedConfigSigByUid.get(cleanUid) === sig;

  saveCachedConfig(cleanUid, normalized);
  if (sessionMasteryStateByUid.has(cleanUid)) {
    const entry = sessionMasteryStateByUid.get(cleanUid);
    entry.config = normalized;
    normalized.batches.forEach((b) => {
      if (!entry.masteryByLibrary[b.id]) entry.masteryByLibrary[b.id] = {};
    });
  }

  if (!unchanged) {
    lastSavedConfigSigByUid.set(cleanUid, sig);
    if (db && !isLocalOnlyUser(cleanUid)) {
      await db.ref(`${DB_PATHS.USERS}/${cleanUid}/wordMasteryConfig`).set(normalized).catch(() => {});
      await db.ref(`${DB_PATHS.LICENSES}/${cleanUid}/wordMasteryConfig`).set(normalized).catch(() => {});
    }
  }
  return normalized;
}

// 舊函式相容
export async function saveMasteryThreshold(uid, db, nextThreshold, libraryId = SYSTEM_LIBRARY_ID) {
  const state = await loadWordMasteryState(uid, db);
  const nextCfg = setLibraryThreshold(state.config, libraryId, nextThreshold);
  return saveMasteryConfig(uid, db, nextCfg);
}

/**
 * 記錄單次單字作答（依指定水庫 libraryId 獨立累計：答對 +1、答錯 -1 最低 0；不直接踢出，待結算確認納入熟練庫 999）
 */
export async function recordWordAttempt(
  uid,
  db,
  masteryOrByLib,
  config,
  idKey,
  isCorrect,
  libraryId = SYSTEM_LIBRARY_ID
) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const cfg = normalizeWordMasteryConfig(config);
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  const libThreshold = getLibraryThreshold(cfg, libId);

  const targetMap = getLibraryMasteryMap(masteryOrByLib, libId);
  const current = Number(targetMap[idKey] || 0);

  if (isInMasteredBank(current)) {
    return { nextStatus: current, credited: false, reachedThreshold: true, threshold: libThreshold, config: cfg };
  }

  const base = Math.max(0, current);
  const nextStatus = isCorrect ? base + 1 : Math.max(0, base - 1);
  targetMap[idKey] = nextStatus;

  if (isMasteryByLibraryContainer(masteryOrByLib)) {
    persistLibraryLocalCache(cleanUid, masteryOrByLib, libId);
  } else {
    saveCachedMastery(cleanUid, targetMap);
  }
  await writeLibraryMasteryPatch(cleanUid, db, libId, { [idKey]: nextStatus });

  return {
    nextStatus,
    credited: Boolean(isCorrect),
    reachedThreshold: nextStatus >= libThreshold,
    threshold: libThreshold,
    config: cfg
  };
}

/**
 * 單筆納入或移出指定水庫的熟練名單（999 / 0）
 */
export async function setWordExcluded(
  uid,
  db,
  idKey,
  excluded,
  masteryOrByLib,
  libraryId = SYSTEM_LIBRARY_ID
) {
  if (!idKey || !masteryOrByLib) return 0;
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  const targetMap = getLibraryMasteryMap(masteryOrByLib, libId);
  const nextVal = excluded ? MASTERED_BANK_CODE : 0;

  if (excluded) {
    targetMap[idKey] = MASTERED_BANK_CODE;
  } else {
    delete targetMap[idKey];
  }

  if (isMasteryByLibraryContainer(masteryOrByLib)) {
    persistLibraryLocalCache(cleanUid, masteryOrByLib, libId);
  } else {
    saveCachedMastery(cleanUid, targetMap);
  }
  await writeLibraryMasteryPatch(cleanUid, db, libId, { [idKey]: excluded ? MASTERED_BANK_CODE : null });
  return nextVal;
}

/**
 * 批次納入或移出指定水庫的熟練名單
 */
export async function batchSetWordsExcluded(
  uid,
  db,
  idKeys,
  excluded,
  masteryOrByLib,
  libraryId = SYSTEM_LIBRARY_ID
) {
  if (!Array.isArray(idKeys) || idKeys.length === 0 || !masteryOrByLib) return 0;
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  const targetMap = getLibraryMasteryMap(masteryOrByLib, libId);
  const patch = {};

  idKeys.forEach((idKey) => {
    if (!idKey) return;
    if (excluded) {
      targetMap[idKey] = MASTERED_BANK_CODE;
      patch[idKey] = MASTERED_BANK_CODE;
    } else {
      delete targetMap[idKey];
      patch[idKey] = null;
    }
  });

  if (isMasteryByLibraryContainer(masteryOrByLib)) {
    persistLibraryLocalCache(cleanUid, masteryOrByLib, libId);
  } else {
    saveCachedMastery(cleanUid, targetMap);
  }
  await writeLibraryMasteryPatch(cleanUid, db, libId, patch);
  return Object.keys(patch).length;
}

/**
 * 批次將達標單字正式納入指定水庫的熟練庫（999）
 */
export async function commitWordsToMasteredBank(
  uid,
  db,
  masteryOrByLib,
  idKeys = [],
  libraryId = SYSTEM_LIBRARY_ID
) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  const targetMap = getLibraryMasteryMap(masteryOrByLib, libId);
  const uniqueIds = [...new Set((idKeys || []).filter(Boolean))];
  if (uniqueIds.length === 0) return 0;

  const patch = {};
  let added = 0;
  uniqueIds.forEach((idKey) => {
    if (!isInMasteredBank(targetMap[idKey])) {
      targetMap[idKey] = MASTERED_BANK_CODE;
      patch[idKey] = MASTERED_BANK_CODE;
      added += 1;
    }
  });

  if (added > 0) {
    if (isMasteryByLibraryContainer(masteryOrByLib)) {
      persistLibraryLocalCache(cleanUid, masteryOrByLib, libId);
    } else {
      saveCachedMastery(cleanUid, targetMap);
    }
    await writeLibraryMasteryPatch(cleanUid, db, libId, patch);
  }
  return added;
}

/**
 * 重置指定單一水庫的熟練紀錄（絕不影響其他水庫！）
 */
export async function resetLibraryMastery(uid, db, masteryByLibrary, libraryId = SYSTEM_LIBRARY_ID) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  const libId = libraryId || SYSTEM_LIBRARY_ID;
  const targetMap = getLibraryMasteryMap(masteryByLibrary, libId);

  Object.keys(targetMap).forEach((k) => delete targetMap[k]);

  if (isMasteryByLibraryContainer(masteryByLibrary)) {
    persistLibraryLocalCache(cleanUid, masteryByLibrary, libId);
  } else {
    saveCachedMastery(cleanUid, {});
  }

  if (db && !isLocalOnlyUser(cleanUid)) {
    const path = libId === SYSTEM_LIBRARY_ID
      ? `${DB_PATHS.USERS}/${cleanUid}/wordMastery`
      : `${DB_PATHS.USERS}/${cleanUid}/wordMasteryByLib/${libId}`;
    await db.ref(path).remove().catch(() => {});
    if (libId === SYSTEM_LIBRARY_ID) {
      await db.ref(`${DB_PATHS.LICENSES}/${cleanUid}/wordMastery`).remove().catch(() => {});
    }
  }
}

export async function clearDeletedLibraryMastery(uid, db, masteryByLibrary, batchId) {
  if (!batchId || batchId === SYSTEM_LIBRARY_ID) return;
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  if (isMasteryByLibraryContainer(masteryByLibrary)) {
    delete masteryByLibrary[batchId];
    persistLibraryLocalCache(cleanUid, masteryByLibrary, batchId);
  }
  if (db && !isLocalOnlyUser(cleanUid)) {
    await db.ref(`${DB_PATHS.USERS}/${cleanUid}/wordMasteryByLib/${batchId}`).remove().catch(() => {});
  }
}

export function getMasterySummary(wordList = [], masteryMap = {}, threshold = DEFAULT_MASTERY_THRESHOLD) {
  const th = sanitizeThreshold(threshold);
  let masteredBankCount = 0;
  let readyCount = 0;

  if (Array.isArray(wordList) && wordList.length > 0) {
    wordList.forEach((item) => {
      const st = Number(masteryMap[item._idKey] || 0);
      if (isInMasteredBank(st)) masteredBankCount++;
      else if (isReadyForMasteredBank(st, th)) readyCount++;
    });
    const total = wordList.length;
    return {
      total,
      masteredBankCount,
      readyCount,
      autoMastered: readyCount,
      manualExcluded: masteredBankCount,
      excludedTotal: masteredBankCount,
      remaining: Math.max(0, total - masteredBankCount)
    };
  }

  Object.values(masteryMap || {}).forEach((raw) => {
    const st = Number(raw || 0);
    if (isInMasteredBank(st)) masteredBankCount++;
    else if (isReadyForMasteredBank(st, th)) readyCount++;
  });

  return {
    total: 0,
    masteredBankCount,
    readyCount,
    autoMastered: readyCount,
    manualExcluded: masteredBankCount,
    excludedTotal: masteredBankCount,
    remaining: 0
  };
}

/**
 * 確認納入熟練庫二次提醒彈窗
 */
export function confirmCommitMasteredModal(wordNames = [], libraryName = SYSTEM_LIBRARY_NAME) {
  return new Promise((resolve) => {
    const existing = document.getElementById("gept-master-confirm-modal");
    if (existing) existing.remove();

    const names = (wordNames || []).filter(Boolean);
    const previewText = names.length <= 8
      ? names.join(", ")
      : `${names.slice(0, 8).join(", ")} 等共 ${names.length} 個單字`;
    const safeLib = String(libraryName || SYSTEM_LIBRARY_NAME)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const safePreview = previewText
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const overlay = document.createElement("div");
    overlay.id = "gept-master-confirm-modal";
    overlay.className = "fixed inset-0 z-[90] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4";
    overlay.innerHTML = `
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border-2 border-amber-400 text-center space-y-4 animate-fade-in" onclick="event.stopPropagation()">
        <div class="w-14 h-14 rounded-2xl bg-amber-100 text-cinnabar flex items-center justify-center text-2xl mx-auto shadow-sm">
          <i class="fa-solid fa-graduation-cap"></i>
        </div>
        <div class="space-y-1.5">
          <h3 class="font-serif text-xl font-black text-indigoInk">確認納入「${safeLib}」熟練庫？</h3>
          <p class="text-sm font-black text-cinnabar bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
            納入熟練庫後，此題庫後面考題不會再出現這些單字！
          </p>
          ${names.length > 0 ? `
            <p class="text-xs text-inkText font-bold bg-paper border border-stone-200 rounded-xl px-3 py-2 text-left leading-relaxed">
              本次將納入（${names.length} 字）：<span class="text-indigoInk font-mono">${safePreview}</span>
            </p>
          ` : ""}
          <p class="text-[11px] text-mutedText pt-0.5">
            （僅影響「${safeLib}」的出題進度；日後仍可於「個人資料 → 題庫設定」移回或重置）
          </p>
        </div>
        <div class="flex gap-2.5 pt-1">
          <button type="button" id="mcm-cancel" class="flex-1 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-inkText font-bold text-sm cursor-pointer">
            暫時保留
          </button>
          <button type="button" id="mcm-confirm" class="flex-1 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-black text-sm shadow cursor-pointer btn-storybook">
            確定納入熟練庫
          </button>
        </div>
      </div>
    `;

    const finish = (ok) => {
      overlay.remove();
      resolve(ok);
    };
    overlay.onclick = () => finish(false);
    overlay.querySelector("#mcm-cancel").onclick = () => finish(false);
    overlay.querySelector("#mcm-confirm").onclick = () => finish(true);
    document.body.appendChild(overlay);
  });
}

function shuffleArrayInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 同步整理所有小水庫：
 * - autoRefill === false（僅手動加入）：只清理無效 key，絕不自動塞入單字（最適合學校段考範圍）
 * - autoRefill === true（自動填滿）：移出本庫已納入熟練庫 (999) 者，不足 fillSize 時從大水庫隨機補滿
 */
export function getCombinedWordBank(geptBank = [], config = null) {
  const cfg = config ? normalizeWordMasteryConfig(config) : normalizeWordMasteryConfig(window.UserStore?.getState?.()?.wordMasteryConfig);
  const customMap = cfg.customWords || {};
  const customList = Object.values(customMap);
  if (customList.length === 0) return geptBank;
  const seen = new Set((geptBank || []).map((it) => it._idKey));
  const merged = [...(geptBank || [])];
  customList.forEach((cw) => {
    if (cw && cw._idKey && !seen.has(cw._idKey)) {
      seen.add(cw._idKey);
      merged.push(cw);
    }
  });
  return merged;
}

export function upsertCustomWordsToConfig(config = createDefaultWordMasteryConfig(), items = []) {
  const cfg = normalizeWordMasteryConfig(config);
  const nextCustom = { ...(cfg.customWords || {}) };
  (items || []).forEach((it) => {
    if (!it || !it.isExternal || !it._idKey || !it.word) return;
    nextCustom[it._idKey] = {
      _idKey: String(it._idKey).trim(),
      word: String(it.word).trim(),
      zh: String(it.zh || "").trim(),
      pos: String(it.pos || "").trim(),
      isExternal: true
    };
  });
  return { ...cfg, customWords: nextCustom };
}

export function reconcileCustomLibraries(wordList = [], masteryByLibrary = {}, config = createDefaultWordMasteryConfig()) {
  const cfg = normalizeWordMasteryConfig(config);
  if (!Array.isArray(wordList) || wordList.length === 0) return cfg;
  const byId = new Set([
    ...wordList.map((it) => it._idKey),
    ...Object.keys(cfg.customWords || {})
  ]);

  const nextBatches = cfg.batches.map((batch) => {
    if (!batch.autoRefill) {
      return {
        ...batch,
        ids: batch.ids.filter((id) => byId.has(id)).slice(0, MAX_ITEMS_PER_BATCH)
      };
    }

    const libMap = getLibraryMasteryMap(masteryByLibrary, batch.id);
    const targetSize = Math.min(sanitizeFillSize(batch.fillSize), MAX_ITEMS_PER_BATCH);
    const kept = batch.ids
      .filter((id) => byId.has(id) && !isInMasteredBank(libMap[id]))
      .slice(0, MAX_ITEMS_PER_BATCH);
    const keptSet = new Set(kept);

    if (kept.length < targetSize) {
      const candidates = wordList.filter((it) => !keptSet.has(it._idKey) && !isInMasteredBank(libMap[it._idKey]));
      shuffleArrayInPlace(candidates);
      const needed = targetSize - kept.length;
      for (let i = 0; i < Math.min(needed, candidates.length); i++) {
        kept.push(candidates[i]._idKey);
      }
    }

    return { ...batch, ids: kept };
  });

  const active = nextBatches.find((b) => b.id === cfg.activeBatchId) || nextBatches[0];
  return {
    ...cfg,
    activeBatchId: active.id,
    batches: nextBatches,
    activeBatchIds: [...active.ids]
  };
}

export function sanitizeCustomLibraries(wordList = [], config = createDefaultWordMasteryConfig(), masteryByLibrary = {}) {
  return reconcileCustomLibraries(wordList, masteryByLibrary, config);
}

export function setBatchGroupFillConfig(config, batchId, { autoRefill, fillSize } = {}) {
  const cfg = normalizeWordMasteryConfig(config);
  const nextBatches = cfg.batches.map((b) => {
    if (b.id !== batchId) return b;
    return {
      ...b,
      autoRefill: autoRefill !== undefined ? Boolean(autoRefill) : b.autoRefill,
      fillSize: fillSize !== undefined ? sanitizeFillSize(fillSize) : b.fillSize
    };
  });
  return { ...cfg, batches: nextBatches };
}

export function createBatchGroup(config, { name = "", threshold = null, autoRefill = false, fillSize = DEFAULT_FILL_SIZE } = {}) {
  const cfg = normalizeWordMasteryConfig(config);
  if (cfg.batches.length >= MAX_BATCH_GROUPS) {
    return { ok: false, reason: "LIMIT_REACHED", batch: null, config: cfg };
  }
  const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
  const defaultLabel = `自訂題庫 ${letters[cfg.batches.length] || (cfg.batches.length + 1)}`;
  const cleanName = String(name || "").trim().slice(0, 24) || defaultLabel;
  const cleanThreshold = sanitizeThreshold(threshold ?? cfg.systemThreshold);
  const newBatch = {
    id: `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    threshold: cleanThreshold,
    autoRefill: Boolean(autoRefill),
    fillSize: sanitizeFillSize(fillSize),
    ids: []
  };
  const nextBatches = [...cfg.batches, newBatch];
  return {
    ok: true,
    batch: newBatch,
    config: {
      ...cfg,
      activeBatchId: newBatch.id,
      batches: nextBatches,
      activeBatchIds: []
    }
  };
}

export function renameBatchGroup(config, batchId, newName) {
  const cfg = normalizeWordMasteryConfig(config);
  const clean = String(newName || "").trim().slice(0, 24);
  if (!clean) return { ok: false, config: cfg };
  const nextBatches = cfg.batches.map((b) => (b.id === batchId ? { ...b, name: clean } : b));
  return { ok: true, config: { ...cfg, batches: nextBatches } };
}

export function deleteBatchGroup(config, batchId) {
  const cfg = normalizeWordMasteryConfig(config);
  if (cfg.batches.length <= 1 || isDefaultCustomBatch(cfg, batchId)) {
    return { ok: false, reason: "PROTECTED_DEFAULT", config: cfg };
  }
  const nextBatches = cfg.batches.filter((b) => b.id !== batchId);
  const nextActive = nextBatches.find((b) => b.id === cfg.activeBatchId) || nextBatches[0];
  const nextQuizLib = cfg.selectedQuizLibraryId === batchId ? SYSTEM_LIBRARY_ID : cfg.selectedQuizLibraryId;
  return {
    ok: true,
    config: {
      ...cfg,
      selectedQuizLibraryId: nextQuizLib,
      activeBatchId: nextActive.id,
      batches: nextBatches,
      activeBatchIds: [...nextActive.ids]
    }
  };
}

export function addWordToActiveBatch(wordList = [], _mastery = {}, config = createDefaultWordMasteryConfig(), targetIdKey = "", batchId = null) {
  const cfg = normalizeWordMasteryConfig(config);
  const byId = new Map(wordList.map((it) => [it._idKey, it]));
  if (!targetIdKey || !byId.has(targetIdKey)) {
    return { added: false, reason: "NOT_FOUND", config: cfg };
  }

  const targetBatch = getActiveBatch(cfg, batchId);
  if (targetBatch.ids.includes(targetIdKey)) {
    return { added: false, reason: "ALREADY_IN_BATCH", config: cfg };
  }
  if (targetBatch.ids.length >= MAX_ITEMS_PER_BATCH) {
    return { added: false, reason: "BATCH_FULL", config: cfg };
  }

  const nextIds = [targetIdKey, ...targetBatch.ids];
  const nextBatches = cfg.batches.map((b) => (b.id === targetBatch.id ? { ...b, ids: nextIds } : b));
  const active = nextBatches.find((b) => b.id === cfg.activeBatchId) || nextBatches[0];

  return {
    added: true,
    reason: "OK",
    batchCount: nextIds.length,
    config: {
      ...cfg,
      batches: nextBatches,
      activeBatchIds: [...active.ids]
    }
  };
}

export function addWordsBulkToActiveBatch(wordList = [], _mastery = {}, config = createDefaultWordMasteryConfig(), targetIdKeys = [], batchId = null) {
  const cfg = normalizeWordMasteryConfig(config);
  const byId = new Map(wordList.map((it) => [it._idKey, it]));
  const targetBatch = getActiveBatch(cfg, batchId);
  const existingSet = new Set(targetBatch.ids || []);

  const addedIds = [];
  const skippedDuplicateIds = [];
  const skippedFullIds = [];
  const seenInput = new Set();
  let remainingSlots = Math.max(0, MAX_ITEMS_PER_BATCH - existingSet.size);

  (targetIdKeys || []).forEach((rawId) => {
    const idKey = String(rawId || "").trim();
    if (!idKey || !byId.has(idKey) || seenInput.has(idKey)) return;
    seenInput.add(idKey);
    if (existingSet.has(idKey)) {
      skippedDuplicateIds.push(idKey);
      return;
    }
    if (remainingSlots <= 0) {
      skippedFullIds.push(idKey);
      return;
    }
    addedIds.push(idKey);
    existingSet.add(idKey);
    remainingSlots -= 1;
  });

  if (addedIds.length === 0) {
    return {
      addedCount: 0,
      addedIds,
      skippedDuplicateIds,
      skippedFullIds,
      batchCount: (targetBatch.ids || []).length,
      config: cfg
    };
  }

  const nextIds = [...addedIds, ...(targetBatch.ids || [])];
  const nextBatches = cfg.batches.map((b) => (b.id === targetBatch.id ? { ...b, ids: nextIds } : b));
  const active = nextBatches.find((b) => b.id === cfg.activeBatchId) || nextBatches[0];

  return {
    addedCount: addedIds.length,
    addedIds,
    skippedDuplicateIds,
    skippedFullIds,
    batchCount: nextIds.length,
    config: {
      ...cfg,
      batches: nextBatches,
      activeBatchIds: [...active.ids]
    }
  };
}

function levenshteinDist(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * 智慧解析批次貼上的英文單字清單（大小寫不敏感，支援換行／逗號／分號／編號／片語，並提供相似字建議）
 */
export function parseBulkWordText(wordList = [], rawText = "") {
  const text = String(rawText || "").trim();
  if (!text) return { matchedItems: [], unmatchedEntries: [] };

  // 建立小寫單字查表（同名多詞性會保留全部或第一個）
  const exactMap = new Map();
  wordList.forEach((it) => {
    const w = getWordText(it).toLowerCase();
    if (!w) return;
    if (!exactMap.has(w)) exactMap.set(w, []);
    exactMap.get(w).push(it);
  });

  // 先依換行／逗號／分號／斜線／頓號切分
  const rawSegments = text
    .split(/[\r\n,，;；、/／|｜\t]+/)
    .map((seg) =>
      seg
        .replace(/^[\d０-９]+[.．、:：)）\]】\-－—\s]+/, "")
        .replace(/^[①-⑳•●◆■★☆\-－—]+/, "")
        .replace(/^[\s「」『』【】（）()""''\[\]]+|[\s「」『』【】（）()""''\[\]]+$/g, "")
        .trim()
    )
    .filter(Boolean);

  // 若某段包含空格但本身不是題庫片語，再依空格拆成單字
  const tokens = [];
  rawSegments.forEach((seg) => {
    const lower = seg.toLowerCase();
    if (exactMap.has(lower)) {
      tokens.push(seg);
      return;
    }
    if (/\s+/.test(seg)) {
      seg.split(/\s+/).forEach((part) => {
        const pLow = part.toLowerCase();
        const clean = exactMap.has(pLow) ? part : cleanWordToken(part);
        if (clean) tokens.push(clean);
      });
    } else {
      const clean = exactMap.has(lower) ? seg : cleanWordToken(seg);
      if (clean) tokens.push(clean);
    }
  });

  const matchedMap = new Map();
  const seenUnmatched = new Set();
  const unmatchedEntries = [];

  const findSuggestions = (tokLower) => {
    if (tokLower.length < 2) return [];
    const maxDist = tokLower.length <= 4 ? 1 : 2;
    const scored = [];
    wordList.forEach((it) => {
      const w = getWordText(it).toLowerCase();
      if (!w || Math.abs(w.length - tokLower.length) > maxDist) return;
      const dist = levenshteinDist(tokLower, w);
      if (dist <= maxDist) {
        scored.push({ item: it, dist, prefixBonus: w.startsWith(tokLower.slice(0, 2)) ? 0 : 1 });
      }
    });
    scored.sort((a, b) => (a.dist - b.dist) || (a.prefixBonus - b.prefixBonus));
    const unique = [];
    const seen = new Set();
    for (const s of scored) {
      if (!seen.has(s.item._idKey)) {
        seen.add(s.item._idKey);
        unique.push(s.item);
      }
      if (unique.length >= 3) break;
    }
    return unique;
  };

  tokens.forEach((tok) => {
    const lower = tok.toLowerCase();
    if (!/[a-z]/i.test(lower)) return;
    if (exactMap.has(lower)) {
      exactMap.get(lower).forEach((item) => {
        if (!matchedMap.has(item._idKey)) matchedMap.set(item._idKey, item);
      });
      return;
    }
    // 清除句點並嘗試動詞三態／詞形還原為原形
    const stripped = cleanWordToken(lower);
    if (stripped && exactMap.has(stripped)) {
      exactMap.get(stripped).forEach((item) => {
        if (!matchedMap.has(item._idKey)) matchedMap.set(item._idKey, item);
      });
      return;
    }
    const stems = getWordStemCandidates(stripped || lower);
    let stemMatched = false;
    for (const st of stems) {
      if (exactMap.has(st)) {
        exactMap.get(st).forEach((item) => {
          if (!matchedMap.has(item._idKey)) matchedMap.set(item._idKey, { ...item, _matchedFrom: tok });
        });
        stemMatched = true;
        break;
      }
    }
    if (stemMatched) return;

    if (seenUnmatched.has(stripped || lower)) return;
    seenUnmatched.add(stripped || lower);
    unmatchedEntries.push({
      token: stripped || tok,
      suggestions: findSuggestions(stripped || lower)
    });
  });

  return {
    matchedItems: [...matchedMap.values()],
    unmatchedEntries
  };
}

export function removeWordFromBatch(config, targetIdKey, batchId = null) {
  return removeWordsFromBatch(config, [targetIdKey], batchId);
}

export function removeWordsFromBatch(config, targetIdKeys = [], batchId = null) {
  const cfg = normalizeWordMasteryConfig(config);
  const targetBatch = getActiveBatch(cfg, batchId);
  const removeSet = new Set((targetIdKeys || []).map((id) => String(id || "").trim()).filter(Boolean));
  if (removeSet.size === 0) return cfg;
  const nextIds = targetBatch.ids.filter((id) => !removeSet.has(id));
  const nextBatches = cfg.batches.map((b) => (b.id === targetBatch.id ? { ...b, ids: nextIds } : b));
  const active = nextBatches.find((b) => b.id === cfg.activeBatchId) || nextBatches[0];

  return {
    ...cfg,
    batches: nextBatches,
    activeBatchIds: [...active.ids]
  };
}

/**
 * 依選中水庫組合出題池（大水庫 或 指定小水庫，各水庫獨立熟練排序）
 */
export function buildQuizPool(wordList = [], masteryOrByLib = {}, config = createDefaultWordMasteryConfig(), options = {}) {
  const cfg = normalizeWordMasteryConfig(config);
  const {
    excludeMastered = true,
    libraryId = null
  } = options;

  const resolvedLibId = libraryId || cfg.selectedQuizLibraryId || SYSTEM_LIBRARY_ID;
  const libMeta = getLibraryMeta(cfg, resolvedLibId);
  const libMap = getLibraryMasteryMap(masteryOrByLib, libMeta.id);

  let baseList = wordList;
  if (!libMeta.isSystem) {
    const combined = getCombinedWordBank(wordList, cfg);
    const idSet = new Set(libMeta.ids || []);
    baseList = combined.filter((it) => idSet.has(it._idKey));
  }

  const filtered = excludeMastered
    ? baseList.filter((it) => !isInMasteredBank(libMap[it._idKey]))
    : [...baseList];

  return filtered
    .map((item) => ({
      item,
      st: getCorrectCount(libMap[item._idKey]),
      rand: Math.random()
    }))
    .sort((a, b) => (a.st !== b.st ? a.st - b.st : a.rand - b.rand))
    .map((e) => e.item);
}

// 向下相容舊版 buildFilteredQuizPool
export function buildFilteredQuizPool(wordList = [], masteryMap = {}, threshold = DEFAULT_MASTERY_THRESHOLD, includeMastered = false) {
  const filtered = includeMastered
    ? [...wordList]
    : wordList.filter((item) => !isInMasteredBank(masteryMap[item._idKey]));
  return filtered
    .map((item) => ({
      item,
      st: getCorrectCount(masteryMap[item._idKey]),
      rand: Math.random()
    }))
    .sort((a, b) => (a.st !== b.st ? a.st - b.st : a.rand - b.rand))
    .map((e) => e.item);
}

/**
 * 列出所有可供測驗選擇的水庫（1 個大水庫 ＋ N 個小水庫）
 */
export function listQuizLibraryOptions(config, systemTotalCount = 0) {
  const cfg = normalizeWordMasteryConfig(config);
  return [
    {
      id: SYSTEM_LIBRARY_ID,
      name: SYSTEM_LIBRARY_NAME,
      isSystem: true,
      count: systemTotalCount,
      threshold: cfg.systemThreshold
    },
    ...cfg.batches.map((b) => ({
      id: b.id,
      name: b.name,
      isSystem: false,
      count: b.ids.length,
      threshold: b.threshold,
      autoRefill: Boolean(b.autoRefill),
      fillSize: sanitizeFillSize(b.fillSize)
    }))
  ];
}

/**
 * 共用純記憶體單字庫載入（不寫 localStorage）
 */
export async function loadSharedWordBank(db = getFirebaseDb(), options = {}) {
  const { trialOnly = false, limit = 50 } = options;

  if (trialOnly) {
    if (Array.isArray(cachedFullWordBankList) && cachedFullWordBankList.length > 0) {
      return cachedFullWordBankList.slice(0, limit);
    }
    if (Array.isArray(cachedTrialWordBankList) && cachedTrialWordBankList.length > 0) {
      return cachedTrialWordBankList;
    }
    if (!db) return [];

    if (!cachedTrialWordBankPromise) {
      cachedTrialWordBankPromise = db.ref(DB_PATHS.WORD_BASIC).limitToFirst(limit).once("value")
        .then((snap) => {
          const raw = snap.val() || {};
          cachedTrialWordBankList = Object.keys(raw).map((k) => ({
            ...raw[k],
            _idKey: k
          }));
          return cachedTrialWordBankList;
        })
        .catch((err) => {
          cachedTrialWordBankPromise = null;
          throw err;
        });
    }
    return cachedTrialWordBankPromise;
  }

  if (Array.isArray(cachedFullWordBankList) && cachedFullWordBankList.length > 0) {
    return cachedFullWordBankList;
  }
  if (!db) return [];

  if (!cachedFullWordBankPromise) {
    cachedFullWordBankPromise = db.ref(DB_PATHS.WORD_BASIC).once("value")
      .then((snap) => {
        const raw = snap.val() || {};
        cachedFullWordBankList = Object.keys(raw).map((k) => ({
          ...raw[k],
          _idKey: k
        }));
        return cachedFullWordBankList;
      })
      .catch((err) => {
        cachedFullWordBankPromise = null;
        throw err;
      });
  }

  return cachedFullWordBankPromise;
}

export function getCachedSentence(idKey) {
  if (!idKey || !sentenceLruCache.has(idKey)) return null;
  const val = sentenceLruCache.get(idKey);
  sentenceLruCache.delete(idKey);
  sentenceLruCache.set(idKey, val);
  return val;
}

export function setCachedSentence(idKey, val) {
  if (!idKey) return;
  if (sentenceLruCache.has(idKey)) {
    sentenceLruCache.delete(idKey);
  }
  sentenceLruCache.set(idKey, val || {});
  while (sentenceLruCache.size > MAX_SENTENCE_CACHE_SIZE) {
    const oldestKey = sentenceLruCache.keys().next().value;
    sentenceLruCache.delete(oldestKey);
  }
}

export async function fetchSentencesOnDemand(db = getFirebaseDb(), idKeys = []) {
  if (!db || !Array.isArray(idKeys) || idKeys.length === 0) return;
  const missing = [...new Set(idKeys.filter((k) => k && !sentenceLruCache.has(k)))];
  if (missing.length === 0) return;

  await Promise.all(
    missing.map((idKey) =>
      db.ref(`${DB_PATHS.WORD_SENTENCES}/${idKey}`).once("value")
        .then((snap) => {
          setCachedSentence(idKey, snap.exists() ? snap.val() : {});
        })
        .catch(() => {
          setCachedSentence(idKey, {});
        })
    )
  );
}

// assets/js/localCache.js
// 輕量版本化本機快取（IndexedDB ＋ 記憶體 Session 快取）
// - 僅供快取公開目錄與靜態中繼資料（如 cards_meta、avatars、announcements、reading_quizzes）
// - 遵循題庫智財保護：絕不將完整 GEPT_Core_Basic / GEPT_Core_Sentences 題庫明文寫入磁碟

import { DB_PATHS } from "./firebaseConfig.js?v=20261210d";

const IDB_NAME = "gept_public_cache_v1";
const IDB_STORE = "kv";
const FALLBACK_TTL_MS = 12 * 60 * 60 * 1000; // 若遠端尚未建立 meta/versions，預設 12 小時內重用快取

let dbOpenPromise = null;
let sessionVersionsPromise = null;
let sessionVersionsObj = null;
const memoryCache = new Map();

function openIdb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbOpenPromise) return dbOpenPromise;

  dbOpenPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbOpenPromise;
}

export async function idbGet(key) {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet(key, value) {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getRemoteVersions(db) {
  if (sessionVersionsObj) return sessionVersionsObj;
  if (!db) return {};
  if (!sessionVersionsPromise) {
    sessionVersionsPromise = db.ref(DB_PATHS.META_VERSIONS).once("value")
      .then((snap) => {
        sessionVersionsObj = snap.exists() && snap.val() && typeof snap.val() === "object"
          ? snap.val()
          : {};
        return sessionVersionsObj;
      })
      .catch(() => {
        sessionVersionsObj = {};
        return sessionVersionsObj;
      });
  }
  return sessionVersionsPromise;
}

/**
 * 讀取版本化快取資料（記憶體 -> IndexedDB -> Firebase）
 */
export async function fetchVersionedData(db, {
  cacheKey,
  versionKey,
  dbPath,
  ttlMs = FALLBACK_TTL_MS,
  forceRefresh = false,
  transform = null
}) {
  if (!cacheKey || !dbPath) return null;

  if (!forceRefresh && memoryCache.has(cacheKey)) {
    return memoryCache.get(cacheKey);
  }

  let remoteVer = null;
  if (db && versionKey) {
    const versions = await getRemoteVersions(db);
    if (versions && versions[versionKey] !== undefined && versions[versionKey] !== null) {
      remoteVer = String(versions[versionKey]);
    }
  }

  if (!forceRefresh) {
    const cached = await idbGet(cacheKey);
    if (cached && cached.data !== undefined && cached.data !== null) {
      const verMatches = remoteVer ? String(cached.version || "") === remoteVer : true;
      const notExpired = remoteVer ? true : (Date.now() - Number(cached.savedAt || 0) < ttlMs);
      if (verMatches && notExpired) {
        memoryCache.set(cacheKey, cached.data);
        return cached.data;
      }
    }
  }

  if (!db) return null;

  try {
    const snap = await db.ref(dbPath).once("value");
    const raw = snap.exists() ? snap.val() : null;
    const data = typeof transform === "function" ? transform(raw) : raw;
    if (data !== null && data !== undefined) {
      memoryCache.set(cacheKey, data);
      idbSet(cacheKey, {
        version: remoteVer || "",
        savedAt: Date.now(),
        data
      }).catch(() => {});
    }
    return data;
  } catch (err) {
    console.warn(`[LocalCache] 讀取 ${dbPath} 失敗，嘗試使用舊快取:`, err);
    const fallback = await idbGet(cacheKey);
    if (fallback && fallback.data !== undefined) {
      memoryCache.set(cacheKey, fallback.data);
      return fallback.data;
    }
    return null;
  }
}

export function clearMemoryCache(cacheKey = null) {
  if (cacheKey) memoryCache.delete(cacheKey);
  else memoryCache.clear();
}

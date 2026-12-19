// assets/js/accessGate.js
// 玩轉 GEPT 英語學院總管制（移植 CHTidoms-local 強化引擎，100% 向下相容既有 GEPT 序號）：
// - Firebase 伺服器校時 (/.info/serverTimeOffset) ＋ 到期日 expireDate 即時監控（無截止日則永久有效）
// - 同 ID 同時在線裝置上限（maxdevice）＋ RTDB Transaction 原子搶占席次 ＋ 45s 心跳 ＋ onDisconnect 自動清除
// - 免序號試用模式（50TEST：前 50 個核心單字 ＋ 2 篇 elem1 閱讀測驗）
// - LINE 官方客服入口（@787ubyzm）

import {
  getFirebaseDb,
  TRIAL_LICENSE_ID,
  LINE_SUPPORT_ID,
  LINE_SUPPORT_URL,
  escapeHtml
} from "./firebaseConfig.js?v=20261212a";

const AUTH_STATE_KEY = "boshen_auth_gate_state";
const DEVICE_ID_KEY = "boshen_device_id";
const HEARTBEAT_INTERVAL_MS = 45 * 1000;
const SESSION_TTL_MS = 180 * 1000;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

let currentMode = "trial"; // "licensed" | "trial"
let activeLicensedId = null;
let activeExpireDate = "";
let activeMaxDevices = 2;
let activeJoinedAt = 0;
let serverTimeOffsetMs = 0;
let serverOffsetReady = false;
let serverOffsetRef = null;
let serverOffsetHandler = null;
let heartbeatTimer = null;
let connectedRef = null;
let connectedHandler = null;
let statusWatchRef = null;
let statusWatchHandler = null;
let expireWatchRef = null;
let expireWatchHandler = null;
let maxDeviceWatchRef = null;
let maxDeviceWatchHandler = null;
let sessionsWatchRef = null;
let sessionsWatchHandler = null;
let visibilityHandler = null;
let isExplicitLogout = false;
let activeGateResolve = null;

export { TRIAL_LICENSE_ID, LINE_SUPPORT_ID, LINE_SUPPORT_URL };

export function normalizeExpireDate(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function formatTaipeiDateStr(ms = Date.now()) {
  const dt = new Date(Number(ms || Date.now()) + TAIPEI_OFFSET_MS);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function attachServerOffsetWatcher(db) {
  if (!db || serverOffsetRef) return;
  try {
    serverOffsetRef = db.ref(".info/serverTimeOffset");
    serverOffsetHandler = (snap) => {
      const val = Number(snap.val());
      if (Number.isFinite(val)) {
        serverTimeOffsetMs = val;
        serverOffsetReady = true;
      }
    };
    serverOffsetRef.on("value", serverOffsetHandler);
  } catch {}
}

function getServerNowMsSync() {
  return Date.now() + (Number.isFinite(serverTimeOffsetMs) ? serverTimeOffsetMs : 0);
}

async function getServerNowMs(db) {
  if (!db) return Date.now();
  attachServerOffsetWatcher(db);
  if (serverOffsetReady) return getServerNowMsSync();
  try {
    const snap = await Promise.race([
      db.ref(".info/serverTimeOffset").once("value"),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500))
    ]);
    if (snap && snap.exists()) {
      const val = Number(snap.val());
      if (Number.isFinite(val)) {
        serverTimeOffsetMs = val;
        serverOffsetReady = true;
      }
    }
  } catch {}
  return getServerNowMsSync();
}

export function evaluateLicenseExpiry(rawExpireDate, nowMs = getServerNowMsSync()) {
  const expireDate = normalizeExpireDate(rawExpireDate);
  if (!expireDate) {
    return {
      hasExpiry: false,
      expireDate: "",
      todayTaipei: formatTaipeiDateStr(nowMs),
      expired: false,
      daysLeft: null
    };
  }
  const todayTaipei = formatTaipeiDateStr(nowMs);
  const [ey, em, ed] = expireDate.split("-").map(Number);
  const [ty, tm, td] = todayTaipei.split("-").map(Number);
  const expDayMs = Date.UTC(ey, em - 1, ed);
  const todayDayMs = Date.UTC(ty, tm - 1, td);
  const daysLeft = Math.round((expDayMs - todayDayMs) / (24 * 60 * 60 * 1000));
  return {
    hasExpiry: true,
    expireDate,
    todayTaipei,
    expired: daysLeft < 0,
    daysLeft
  };
}

export function getLicenseExpiryInfo() {
  if (isTrialMode()) {
    return {
      hasExpiry: false,
      expireDate: "",
      todayTaipei: formatTaipeiDateStr(getServerNowMsSync()),
      expired: false,
      daysLeft: null
    };
  }
  const saved = getSavedAuthState();
  const exp = activeExpireDate || saved?.expireDate || "";
  return evaluateLicenseExpiry(exp, getServerNowMsSync());
}

export function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (id && /^[a-zA-Z0-9_-]{8,64}$/.test(id)) return id;
    const rand = Math.random().toString(36).slice(2, 10);
    id = `dev_${Date.now().toString(36)}_${rand}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `dev_mem_${Date.now().toString(36)}`;
  }
}

function getDeviceLabel() {
  const ua = navigator.userAgent || "";
  let os = "裝置";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "瀏覽器";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  return `${os} / ${browser}`;
}

export function getSavedAuthState() {
  try {
    const raw = localStorage.getItem(AUTH_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function saveAuthState(nextObj) {
  try {
    localStorage.setItem(AUTH_STATE_KEY, JSON.stringify(nextObj));
  } catch {}
}

function clearAuthState() {
  try {
    localStorage.removeItem(AUTH_STATE_KEY);
  } catch {}
}

export function isTrialMode() {
  if (currentMode === "licensed" && activeLicensedId && activeLicensedId !== TRIAL_LICENSE_ID) {
    return false;
  }
  const saved = getSavedAuthState();
  if (saved?.confirmed && saved.mode === "licensed" && saved.licenseId && saved.licenseId !== TRIAL_LICENSE_ID) {
    return false;
  }
  return true;
}

export function getAccessLimits() {
  const trial = isTrialMode();
  return {
    isTrial: trial,
    wordLimit: trial ? 50 : Infinity,
    readingLimit: trial ? 2 : Infinity,
    readingDifficulty: trial ? "elem1" : "all",
    trialId: TRIAL_LICENSE_ID
  };
}

function parseMaxDevices(raw) {
  return Math.max(1, Math.floor(Number(raw) || 2));
}

function getActiveSessionsList(rawSessions, nowMs) {
  if (!rawSessions || typeof rawSessions !== "object") return [];
  const list = [];
  Object.keys(rawSessions).forEach((devId) => {
    const item = rawSessions[devId];
    if (!item || typeof item !== "object") return;
    const lastSeen = Number(item.lastSeen || 0);
    if (!lastSeen || nowMs - lastSeen > SESSION_TTL_MS) return;
    list.push({
      deviceId: devId,
      deviceInfo: String(item.deviceInfo || "其他裝置"),
      joinedAt: Number(item.joinedAt || lastSeen || nowMs),
      lastSeen
    });
  });
  list.sort((a, b) => (a.joinedAt - b.joinedAt) || a.deviceId.localeCompare(b.deviceId));
  return list;
}

async function claimActiveSessionFallback(db, licenseId, deviceId, maxDevices, preferredJoinedAt = 0, initialSessions = null) {
  const nowMs = getServerNowMsSync();
  const devLabel = getDeviceLabel();
  let sessions = initialSessions;

  if (!sessions || typeof sessions !== "object") {
    const snap = await db.ref(`licenses/${licenseId}/activeSessions`).once("value");
    sessions = snap.exists() && snap.val() && typeof snap.val() === "object" ? snap.val() : {};
  }

  const staleCleanup = {};
  const otherActiveDevices = [];
  let prevJoinedAt = 0;

  Object.keys(sessions).forEach((devId) => {
    const item = sessions[devId];
    if (!item || typeof item !== "object") {
      staleCleanup[devId] = null;
      return;
    }
    const lastSeen = Number(item.lastSeen || 0);
    if (!lastSeen || nowMs - lastSeen > SESSION_TTL_MS) {
      staleCleanup[devId] = null;
      return;
    }
    if (devId === deviceId) {
      prevJoinedAt = Number(item.joinedAt || lastSeen || 0);
      return;
    }
    otherActiveDevices.push({
      deviceId: devId,
      deviceInfo: String(item.deviceInfo || "其他裝置"),
      joinedAt: Number(item.joinedAt || lastSeen || nowMs),
      lastSeen
    });
  });

  if (Object.keys(staleCleanup).length > 0) {
    await db.ref(`licenses/${licenseId}/activeSessions`).update(staleCleanup).catch(() => {});
  }

  if (otherActiveDevices.length >= maxDevices) {
    return { ok: false, otherActiveDevices };
  }

  const joinedAt = Number(prevJoinedAt || preferredJoinedAt || nowMs);
  const sessionRef = db.ref(`licenses/${licenseId}/activeSessions/${deviceId}`);
  await sessionRef.onDisconnect().remove().catch(() => {});
  await sessionRef.set({
    deviceId,
    deviceInfo: devLabel,
    joinedAt,
    lastSeen: nowMs
  });

  return { ok: true, joinedAt };
}

async function claimActiveSessionAtomic(db, licenseId, deviceId, maxDevices, preferredJoinedAt = 0, initialSessions = null) {
  const sessionsRef = db.ref(`licenses/${licenseId}/activeSessions`);
  const devLabel = getDeviceLabel();
  let blockedList = [];

  try {
    const txRes = await sessionsRef.transaction((currentData) => {
      const nowMs = getServerNowMsSync();
      const cleaned = {};
      const others = [];
      const src = currentData && typeof currentData === "object" ? currentData : {};

      Object.keys(src).forEach((devId) => {
        const item = src[devId];
        if (!item || typeof item !== "object") return;
        const lastSeen = Number(item.lastSeen || 0);
        if (!lastSeen || nowMs - lastSeen > SESSION_TTL_MS) return;
        cleaned[devId] = item;
        if (devId !== deviceId) {
          others.push({
            deviceId: devId,
            deviceInfo: String(item.deviceInfo || "其他裝置"),
            joinedAt: Number(item.joinedAt || lastSeen || nowMs)
          });
        }
      });

      if (others.length >= maxDevices) {
        blockedList = others;
        return;
      }

      const prevSelf = cleaned[deviceId];
      const joinedAt = Number(prevSelf?.joinedAt || preferredJoinedAt || nowMs);
      cleaned[deviceId] = {
        deviceId,
        deviceInfo: devLabel,
        joinedAt,
        lastSeen: nowMs
      };
      return cleaned;
    });

    if (!txRes.committed) {
      const snapSessions = txRes.snapshot?.val?.() || {};
      const nowMs = getServerNowMsSync();
      const activeOthers = getActiveSessionsList(snapSessions, nowMs).filter((d) => d.deviceId !== deviceId);
      const displayList = activeOthers.length > 0 ? activeOthers : blockedList;
      return { ok: false, otherActiveDevices: displayList };
    }

    const finalSelf = txRes.snapshot?.val?.()?.[deviceId];
    return {
      ok: true,
      joinedAt: Number(finalSelf?.joinedAt || preferredJoinedAt || getServerNowMsSync())
    };
  } catch (txErr) {
    console.warn("[AccessGate] 原子交易寫入受限，自動降級為單裝置節點登記:", txErr?.code || txErr?.message || txErr);
    return claimActiveSessionFallback(db, licenseId, deviceId, maxDevices, preferredJoinedAt, initialSessions);
  }
}

function stopSessionKeepAlive() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (connectedRef && connectedHandler) {
    connectedRef.off("value", connectedHandler);
    connectedRef = null;
    connectedHandler = null;
  }
  if (statusWatchRef && statusWatchHandler) {
    statusWatchRef.off("value", statusWatchHandler);
    statusWatchRef = null;
    statusWatchHandler = null;
  }
  if (expireWatchRef && expireWatchHandler) {
    expireWatchRef.off("value", expireWatchHandler);
    expireWatchRef = null;
    expireWatchHandler = null;
  }
  if (maxDeviceWatchRef && maxDeviceWatchHandler) {
    maxDeviceWatchRef.off("value", maxDeviceWatchHandler);
    maxDeviceWatchRef = null;
    maxDeviceWatchHandler = null;
  }
  if (sessionsWatchRef && sessionsWatchHandler) {
    sessionsWatchRef.off("value", sessionsWatchHandler);
    sessionsWatchRef = null;
    sessionsWatchHandler = null;
  }
  if (visibilityHandler && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
}

function startSessionKeepAlive(licenseId, deviceId) {
  stopSessionKeepAlive();
  const db = getFirebaseDb();
  if (!db) return;
  attachServerOffsetWatcher(db);

  let isReclaiming = false;
  let isKickingSelf = false;

  const checkExpiryAndKick = (expVal) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return false;
    const info = evaluateLicenseExpiry(expVal, getServerNowMsSync());
    if (info.expired) {
      isKickingSelf = true;
      logoutSession({
        showGate: true,
        notice: `序號「${licenseId}」已於 ${info.expireDate} 到期停用，如需續約請聯繫 LINE 客服 ${LINE_SUPPORT_ID}。`
      });
      return true;
    }
    return false;
  };

  const kickDueToLimit = (noticeText) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    isKickingSelf = true;
    logoutSession({ showGate: true, notice: noticeText });
  };

  const sessionRef = db.ref(`licenses/${licenseId}/activeSessions/${deviceId}`);
  const sendHeartbeat = () => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    if (checkExpiryAndKick(activeExpireDate)) return;
    const nowMs = getServerNowMsSync();
    sessionRef.update({
      deviceId,
      deviceInfo: getDeviceLabel(),
      joinedAt: activeJoinedAt || nowMs,
      lastSeen: nowMs
    }).catch(() => {});
  };

  const tryReclaimOrKick = async (reasonPrefix = "") => {
    if (isReclaiming || activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    isReclaiming = true;
    try {
      const res = await claimActiveSessionAtomic(db, licenseId, deviceId, activeMaxDevices, activeJoinedAt);
      if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
      if (res.ok) {
        activeJoinedAt = res.joinedAt;
        sessionRef.onDisconnect().remove().catch(() => {});
      } else {
        const listText = (res.otherActiveDevices || []).map((d) => d.deviceInfo).join("、") || "其他裝置";
        kickDueToLimit(
          `${reasonPrefix}序號「${licenseId}」已達同時在線裝置上限（${activeMaxDevices} 台），目前在線：${listText}。請先於其他裝置登出後再重新登入。`
        );
      }
    } catch {}
    finally {
      isReclaiming = false;
    }
  };

  connectedRef = db.ref(".info/connected");
  connectedHandler = (snap) => {
    if (snap.val() === true && activeLicensedId === licenseId && !isExplicitLogout && !isKickingSelf) {
      sessionRef.onDisconnect().remove().catch(() => {});
      tryReclaimOrKick("網路重連時偵測到");
    }
  };
  connectedRef.on("value", connectedHandler);

  sessionsWatchRef = db.ref(`licenses/${licenseId}/activeSessions`);
  sessionsWatchHandler = (snap) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    const raw = snap.val() || {};
    const nowMs = getServerNowMsSync();
    const activeList = getActiveSessionsList(raw, nowMs);
    const hasSelf = activeList.some((d) => d.deviceId === deviceId);

    if (!hasSelf) {
      const otherActive = activeList.filter((d) => d.deviceId !== deviceId);
      if (otherActive.length >= activeMaxDevices) {
        const listText = otherActive.map((d) => d.deviceInfo).join("、");
        kickDueToLimit(
          `此裝置因閒置或斷線離線，且序號「${licenseId}」目前已有 ${activeMaxDevices} 台裝置在線（${listText}）。請先登出其他裝置後再重新登入。`
        );
      } else {
        tryReclaimOrKick("");
      }
      return;
    }

    if (activeList.length > activeMaxDevices) {
      const allowedIds = new Set(activeList.slice(0, activeMaxDevices).map((d) => d.deviceId));
      if (!allowedIds.has(deviceId)) {
        const winners = activeList.slice(0, activeMaxDevices).map((d) => d.deviceInfo).join("、");
        kickDueToLimit(
          `序號「${licenseId}」已達同時在線裝置上限（${activeMaxDevices} 台），系統已保留先登入的裝置（${winners}），請先於其他裝置登出後再試。`
        );
      }
    }
  };
  sessionsWatchRef.on("value", sessionsWatchHandler);

  maxDeviceWatchRef = db.ref(`licenses/${licenseId}/maxdevice`);
  maxDeviceWatchHandler = (snap) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    const val = snap.val();
    if (val !== null && val !== undefined && String(val).trim() !== "") {
      activeMaxDevices = parseMaxDevices(val);
    }
  };
  maxDeviceWatchRef.on("value", maxDeviceWatchHandler);

  heartbeatTimer = setInterval(() => {
    sendHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);

  if (typeof document !== "undefined") {
    visibilityHandler = () => {
      if (document.visibilityState === "visible" && activeLicensedId === licenseId && !isExplicitLogout && !isKickingSelf) {
        tryReclaimOrKick("回到頁面時偵測到");
      }
    };
    document.addEventListener("visibilitychange", visibilityHandler);
  }

  statusWatchRef = db.ref(`licenses/${licenseId}/status`);
  statusWatchHandler = (snap) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    const st = String(snap.val() || "").trim();
    if (st && st !== "啟用") {
      isKickingSelf = true;
      logoutSession({
        showGate: true,
        notice: `序號「${licenseId}」狀態已變更為「${st}」，請聯繫 LINE 客服 ${LINE_SUPPORT_ID}。`
      });
    }
  };
  statusWatchRef.on("value", statusWatchHandler);

  expireWatchRef = db.ref(`licenses/${licenseId}/expireDate`);
  expireWatchHandler = (snap) => {
    if (activeLicensedId !== licenseId || isExplicitLogout || isKickingSelf) return;
    activeExpireDate = normalizeExpireDate(snap.val());
    const saved = getSavedAuthState();
    if (saved && saved.licenseId === licenseId) {
      saveAuthState({ ...saved, expireDate: activeExpireDate });
    }
    checkExpiryAndKick(activeExpireDate);
  };
  expireWatchRef.on("value", expireWatchHandler);
}

export async function enterTrialMode() {
  stopSessionKeepAlive();
  isExplicitLogout = false;
  currentMode = "trial";
  activeLicensedId = null;
  activeExpireDate = "";
  activeMaxDevices = 2;
  activeJoinedAt = 0;

  saveAuthState({
    confirmed: true,
    mode: "trial",
    licenseId: TRIAL_LICENSE_ID,
    updatedAt: Date.now()
  });

  if (window.UserStore) {
    await window.UserStore.switchUser(TRIAL_LICENSE_ID);
  }
  syncAuthHeaderButton();
  return { ok: true, mode: "trial", licenseId: TRIAL_LICENSE_ID };
}

export async function verifyAndLoginLicense(rawLicenseId) {
  const cleanId = String(rawLicenseId || "")
    .trim()
    .toUpperCase()
    .replace(/[.#$\[\]\/]/g, "_");

  if (!cleanId) {
    return { ok: false, message: "請輸入授權序號（ID）。" };
  }

  if (cleanId === TRIAL_LICENSE_ID) {
    return enterTrialMode();
  }

  const db = getFirebaseDb();
  if (!db) {
    return { ok: false, message: "無法連線至雲端驗證服務，請確認網路狀態或先使用試用模式。" };
  }

  let licData = null;
  try {
    const snap = await db.ref(`licenses/${cleanId}`).once("value");
    if (!snap.exists()) {
      return {
        ok: false,
        code: "NOT_FOUND",
        message: `找不到授權序號「${cleanId}」，請確認是否輸入正確，或聯繫 LINE 客服 ${LINE_SUPPORT_ID}。`
      };
    }
    licData = snap.val() || {};
  } catch (err) {
    console.error("[AccessGate] 驗證序號連線失敗:", err);
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: "無法連線至雲端驗證服務，請檢查網路後重試。"
    };
  }

  const status = String(licData.status || licData["狀況"] || "").trim();
  if (status !== "啟用") {
    return {
      ok: false,
      code: "INACTIVE",
      message: `序號「${cleanId}」目前狀態為「${status || "未啟用"}」，須為「啟用」方可登入。請聯繫 LINE 客服 ${LINE_SUPPORT_ID}。`
    };
  }

  const serverNowMs = await getServerNowMs(db);
  const expiryInfo = evaluateLicenseExpiry(licData.expireDate ?? licData["截止日期"], serverNowMs);
  if (expiryInfo.expired) {
    return {
      ok: false,
      code: "EXPIRED",
      expireDate: expiryInfo.expireDate,
      message: `序號「${cleanId}」已於 ${expiryInfo.expireDate} 到期停用，如需續約請聯繫 LINE 客服 ${LINE_SUPPORT_ID}。`
    };
  }

  const rawMax = licData.maxdevice ?? licData.maxDevice ?? licData["允許裝置數"] ?? 2;
  const maxDevices = parseMaxDevices(rawMax);
  const myDeviceId = getOrCreateDeviceId();

  let claimRes = null;
  try {
    claimRes = await claimActiveSessionAtomic(db, cleanId, myDeviceId, maxDevices, 0, licData.activeSessions || null);
  } catch (err) {
    console.error("[AccessGate] 驗證在線裝置數失敗:", err);
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: `無法完成裝置數量驗證（${err?.code || err?.message || "連線異常"}），請檢查網路狀態或 Firebase 寫入權限後重試。`
    };
  }

  if (!claimRes.ok) {
    const listText = (claimRes.otherActiveDevices || []).map((d) => d.deviceInfo).join("、") || "其他裝置";
    return {
      ok: false,
      code: "MAX_DEVICES",
      message: `序號「${cleanId}」已達同時在線裝置上限（${maxDevices} 台），目前在線：${listText}。請先於其他裝置登出後再試。`
    };
  }

  isExplicitLogout = false;
  currentMode = "licensed";
  activeLicensedId = cleanId;
  activeExpireDate = expiryInfo.expireDate;
  activeMaxDevices = maxDevices;
  activeJoinedAt = claimRes.joinedAt || serverNowMs;

  db.ref(`licenses/${cleanId}/activeSessions/${myDeviceId}`).onDisconnect().remove().catch(() => {});
  startSessionKeepAlive(cleanId, myDeviceId);

  saveAuthState({
    confirmed: true,
    mode: "licensed",
    licenseId: cleanId,
    expireDate: expiryInfo.expireDate,
    updatedAt: serverNowMs
  });

  if (window.UserStore) {
    await window.UserStore.initFirebase({ compatDb: db });
    await window.UserStore.switchUser(cleanId);
  }

  syncAuthHeaderButton();
  return { ok: true, mode: "licensed", licenseId: cleanId };
}

export async function logoutSession({ showGate = true, notice = "" } = {}) {
  const prevId = activeLicensedId;
  const devId = getOrCreateDeviceId();
  isExplicitLogout = true;
  stopSessionKeepAlive();

  if (prevId && prevId !== TRIAL_LICENSE_ID) {
    const db = getFirebaseDb();
    if (db) {
      await db.ref(`licenses/${prevId}/activeSessions/${devId}`).remove().catch(() => {});
    }
  }

  currentMode = "trial";
  activeLicensedId = null;
  activeExpireDate = "";
  activeMaxDevices = 2;
  activeJoinedAt = 0;
  clearAuthState();
  syncAuthHeaderButton();

  if (showGate) {
    await openUpgradeGate({ notice, forceRequireAction: true });
    if (typeof window.reloadCurrentModule === "function") {
      window.reloadCurrentModule();
    }
  }
}

export function syncAuthHeaderButton() {
  const btn = document.getElementById("top-auth-action-btn");
  const pill = document.getElementById("header-mode-pill");
  const trial = isTrialMode();

  if (pill) {
    if (trial) {
      pill.textContent = "50 字試用模式";
      pill.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300";
    } else {
      pill.textContent = "正式授權版";
      pill.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300";
    }
  }

  if (btn) {
    const closeAvatarPopover = () => {
      const pop = document.getElementById("avatar-popover");
      const menuBtn = document.getElementById("avatar-menu-btn");
      if (pop) pop.classList.add("hidden");
      if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
    };
    if (trial) {
      btn.innerHTML = `<i class="fa-solid fa-key"></i><span>序號登入</span>`;
      btn.className = "w-full bg-cinnabar hover:bg-cinnabarHover text-white text-xs font-black px-3 py-2.5 rounded-xl shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer btn-storybook";
      btn.onclick = () => {
        closeAvatarPopover();
        openUpgradeGate();
      };
    } else {
      btn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i><span>切換 / 登出序號</span>`;
      btn.className = "w-full bg-indigoInk hover:bg-indigoLight text-white text-xs font-black px-3 py-2.5 rounded-xl shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer btn-storybook";
      btn.onclick = () => {
        closeAvatarPopover();
        openUpgradeGate({ showLogoutOption: true });
      };
    }
  }
}

function closeGateModal(result) {
  const modal = document.getElementById("gept-access-gate-modal");
  if (modal) modal.remove();
  if (activeGateResolve) {
    const fn = activeGateResolve;
    activeGateResolve = null;
    fn(result);
  }
}

export function openUpgradeGate({ notice = "", forceRequireAction = false, showLogoutOption = false } = {}) {
  return new Promise((resolve) => {
    const existing = document.getElementById("gept-access-gate-modal");
    if (existing) existing.remove();
    activeGateResolve = resolve;

    const trial = isTrialMode();
    const snap = window.UserStore?.getState?.() || { userId: TRIAL_LICENSE_ID, profile: {} };
    const currentId = activeLicensedId || snap.userId || TRIAL_LICENSE_ID;
    const deviceLabel = getDeviceLabel();

    const modal = document.createElement("div");
    modal.id = "gept-access-gate-modal";
    modal.className = "fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto";
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-indigoInk/20 relative animate-fade-in my-auto">
        <div class="bg-gradient-to-r from-indigoInk via-indigoLight to-slate-800 px-6 py-6 text-white relative text-center">
          ${!forceRequireAction ? `
            <button type="button" id="gate-close-btn" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer">
              <i class="fa-solid fa-xmark"></i>
            </button>
          ` : ""}
          <div class="w-14 h-14 rounded-2xl bg-white/15 border-2 border-amber-300/80 text-amber-300 flex items-center justify-center text-xl mx-auto mb-3 shadow-lg">
            <span class="font-serif font-black">GEPT</span>
          </div>
          <h2 class="font-serif text-2xl font-black tracking-wide">智柏數位教育｜GEPT 初級英檢學院</h2>
          <p class="text-xs text-indigo-100 mt-1">
            免註冊帳密！輸入專屬授權序號即刻跨裝置同步單字進度與卡牌收藏
          </p>
        </div>

        <div class="p-5 sm:p-6 space-y-4 bg-paper">
          ${notice ? `
            <div class="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-cinnabar flex items-start gap-2">
              <i class="fa-solid fa-triangle-exclamation mt-0.5 shrink-0"></i>
              <span>${escapeHtml(notice)}</span>
            </div>
          ` : ""}

          ${!trial && showLogoutOption ? `
            <div class="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-200 text-xs text-emerald-950 flex items-center justify-between gap-3">
              <div class="space-y-0.5">
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span class="font-black text-sm">已登入序號：${escapeHtml(currentId)}</span>
                </div>
                <div class="text-emerald-700">
                  點數 ${Number(snap.profile?.points || 0)} 點・目前裝置：${escapeHtml(deviceLabel)}
                </div>
              </div>
              <button type="button" id="gate-logout-btn" class="px-3.5 py-2 rounded-xl bg-white border border-rose-300 text-cinnabar font-black hover:bg-rose-50 cursor-pointer shrink-0">
                <i class="fa-solid fa-right-from-bracket mr-1"></i>登出
              </button>
            </div>
          ` : ""}

          <div class="bg-white rounded-2xl p-4 sm:p-5 border border-stone-200 shadow-sm space-y-3">
            <div class="flex items-center justify-between">
              <span class="text-sm font-black text-indigoInk flex items-center gap-1.5">
                <i class="fa-solid fa-key text-amber-500"></i> 正式學員序號登入
              </span>
              <span class="text-[11px] font-bold text-mutedText bg-paperDark px-2 py-0.5 rounded-lg">
                <i class="fa-solid fa-laptop mr-1"></i>${escapeHtml(deviceLabel)}
              </span>
            </div>

            <form id="gate-login-form" class="space-y-3">
              <div>
                <input
                  id="gate-license-input"
                  type="text"
                  autocomplete="off"
                  placeholder="請輸入您的專屬授權序號"
                  value="${!trial ? escapeHtml(currentId) : ""}"
                  class="w-full px-4 py-3.5 rounded-xl bg-paper border-2 border-stone-300 focus:border-indigoInk focus:bg-white focus:outline-none text-base font-black tracking-widest uppercase text-center text-indigoInk"
                />
              </div>

              <div id="gate-error-msg" class="hidden p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-cinnabar"></div>

              <button type="submit" id="gate-submit-btn" class="w-full py-3.5 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2 btn-storybook">
                <i class="fa-solid fa-unlock-keyhole"></i>
                <span>驗證序號並進入學院</span>
              </button>
            </form>
          </div>

          <div class="bg-gradient-to-br from-amber-50 to-orange-50/70 rounded-2xl p-4 border-2 border-amber-200 space-y-2.5">
            <div class="font-black text-sm text-amber-950 flex items-center gap-1.5">
              <i class="fa-solid fa-sparkles text-amber-600"></i> 尚未有授權序號？先免費體驗！
            </div>
            <p class="text-[11px] text-amber-900/90 leading-relaxed">
              開放前 50 個初級核心單字＋ 2 篇 elem1 閱讀測驗，完整體驗英文語音朗讀、自訂題庫與卡牌召喚。
            </p>
            <button type="button" id="gate-trial-btn" class="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-indigoInk font-black text-xs sm:text-sm shadow-sm transition-all cursor-pointer">
              <i class="fa-solid fa-book-open-reader mr-1.5"></i> 免序號直接進入試用模式
            </button>
          </div>

          <div class="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-mutedText">
            <span>需要購買正式序號或帳號協助？</span>
            <a href="${LINE_SUPPORT_URL}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black shadow-sm">
              <i class="fa-brands fa-line text-sm"></i>
              <span>LINE 客服 ${LINE_SUPPORT_ID}</span>
            </a>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const closeBtn = modal.querySelector("#gate-close-btn");
    if (closeBtn) {
      closeBtn.onclick = () => closeGateModal({ cancelled: true });
    }

    const goHomeAfterAuth = () => {
      if (window.location.hash !== "#home") {
        window.location.hash = "home";
      } else {
        window.reloadCurrentModule?.();
      }
    };

    const logoutBtn = modal.querySelector("#gate-logout-btn");
    if (logoutBtn) {
      logoutBtn.onclick = async () => {
        await logoutSession({ showGate: false });
        await enterTrialMode();
        closeGateModal({ ok: true, mode: "trial" });
        window.showToast?.("已登出正式序號，切換回試用模式", "info");
        goHomeAfterAuth();
      };
    }

    const form = modal.querySelector("#gate-login-form");
    const input = modal.querySelector("#gate-license-input");
    const errEl = modal.querySelector("#gate-error-msg");
    const submitBtn = modal.querySelector("#gate-submit-btn");

    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add("hidden");
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>雲端驗證序號中...</span>`;

      const res = await verifyAndLoginLicense(input.value);
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i class="fa-solid fa-unlock-keyhole"></i><span>驗證序號並進入學院</span>`;

      if (!res.ok) {
        errEl.textContent = res.message || "序號驗證失敗";
        errEl.classList.remove("hidden");
        return;
      }

      closeGateModal(res);
      window.showToast?.(
        res.mode === "trial" ? "已進入 50 字免費試用模式" : `歡迎回來！序號 ${res.licenseId} 驗證成功`,
        "success"
      );
      goHomeAfterAuth();
    };

    modal.querySelector("#gate-trial-btn").onclick = async () => {
      const res = await enterTrialMode();
      closeGateModal(res);
      window.showToast?.("已進入免序號試用模式（前 50 個單字 ＋ 2 篇基礎閱讀）", "info");
      goHomeAfterAuth();
    };
  });
}

export async function ensureAccessReady() {
  const db = getFirebaseDb();
  if (window.UserStore && db) {
    await window.UserStore.initFirebase({ compatDb: db }).catch(() => {});
  }

  const saved = getSavedAuthState();
  if (saved?.confirmed) {
    if (saved.mode === "licensed" && saved.licenseId && saved.licenseId !== TRIAL_LICENSE_ID) {
      const res = await verifyAndLoginLicense(saved.licenseId);
      if (res.ok) {
        syncAuthHeaderButton();
        return res;
      }
      return openUpgradeGate({ notice: res.message, forceRequireAction: true });
    }
    if (saved.mode === "trial") {
      return enterTrialMode();
    }
  }

  return openUpgradeGate({ forceRequireAction: true });
}

if (typeof window !== "undefined") {
  window.AccessGate = {
    isTrialMode,
    getAccessLimits,
    getLicenseExpiryInfo,
    evaluateLicenseExpiry,
    openUpgradeGate,
    verifyAndLoginLicense,
    enterTrialMode,
    logoutSession,
    syncAuthHeaderButton
  };
}

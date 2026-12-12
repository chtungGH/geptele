// assets/js/groupBoggleStore.js?v=20261210k
// GEPT Oxford Club — 共學小組「合作 Boggle」即時同步引擎
// 支援：
// 1. Firebase RTDB 跨裝置即時同步（.info/connected 斷線偵測、.info/serverTimeOffset 伺服器校時、transaction 先搶先贏防重複、onDisconnect 在線偵測）
// 2. 本機／試用沙盒自動降級（含 BroadcastChannel 同瀏覽器多分頁即時同步 ＋ 模擬隊友挖字體驗）

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { isTrialMode } from "./accessGate.js?v=20261212a";
import {
  isUsingLocalSandbox,
  getSandboxRootForTrade,
  saveSandboxRootForTrade,
  canUserManageGroups,
  pushGroupFeed
} from "./groupStore.js?v=20261212b";
import { calcBoggleWordScore } from "./boggleEngine.js?v=20261212a";

export const COOP_MILESTONES = [
  { pct: 25, label: "銅寶箱 25%", pts: 10, icon: "🥉" },
  { pct: 50, label: "銀寶箱 50%", pts: 20, icon: "🥈" },
  { pct: 80, label: "金寶箱 80%", pts: 30, icon: "🥇" }
];

export const COOP_TIME_MODES = [
  { key: "0", label: "♾️ 不限時接力", seconds: 0 },
  { key: "180", label: "⏱️ 限時 3 分鐘", seconds: 180 },
  { key: "300", label: "⏱️ 限時 5 分鐘", seconds: 300 }
];

const BROADCAST_CHANNEL_NAME = "gept_coop_boggle_sync_v1";
const PRESENCE_STALE_MS = 90 * 1000;

let serverTimeOffsetMs = 0;
let offsetBound = false;
let broadcastChannel = null;

function getChannel() {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!broadcastChannel) {
    try { broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME); } catch {}
  }
  return broadcastChannel;
}

function getActor() {
  const snap = window.UserStore?.getState?.() || {};
  const uid = String(snap.userId || localStorage.getItem("boshen_license_key") || "50TEST").trim().toUpperCase();
  const p = snap.profile || {};
  const name = String(p.name || "").trim() || (uid === "50TEST" ? "試用學員" : uid);
  const avatarUrl = String(p.avatarUrl || p.avatar || "").trim();
  return { uid, name, avatarUrl };
}

function useSandbox(uid) {
  return isUsingLocalSandbox() || isTrialMode() || !uid || uid === "50TEST" || uid === "GUEST";
}

function broadcastSandboxUpdate(groupId) {
  try { window.dispatchEvent(new CustomEvent("gept:coop-boggle-updated", { detail: { groupId } })); } catch {}
  try { getChannel()?.postMessage({ type: "boggle_updated", groupId, ts: Date.now() }); } catch {}
}

export function getServerNowMs() {
  return Date.now() + serverTimeOffsetMs;
}

function ensureServerTimeOffset(db) {
  if (offsetBound || !db) return;
  offsetBound = true;
  try {
    db.ref(".info/serverTimeOffset").on("value", (snap) => {
      if (snap.exists()) serverTimeOffsetMs = Number(snap.val() || 0);
    });
  } catch {}
}

/**
 * 監聽共學小組 Boggle 房間與即時連線狀態
 * @returns {() => void} unsubscribe
 */
export function subscribeCoopBoggleRoom(groupId, onRoomUpdate, onConnState, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId || typeof onRoomUpdate !== "function") return () => {};

  if (useSandbox(actor.uid) || !db) {
    onConnState?.("sandbox");
    const emit = () => {
      const sb = getSandboxRootForTrade();
      const room = sb.groups?.[groupId]?.boggleRoom || null;
      onRoomUpdate(room ? JSON.parse(JSON.stringify(room)) : null);
    };
    emit();

    const onLocalEv = (e) => {
      if (!e?.detail?.groupId || e.detail.groupId === groupId) emit();
    };
    const onStorageEv = (e) => {
      if (!e.key || e.key === "gept_groups_local_sandbox_v1") emit();
    };
    const ch = getChannel();
    const onMsg = (e) => {
      if (e?.data?.type === "boggle_updated" && e.data.groupId === groupId) emit();
    };

    window.addEventListener("gept:coop-boggle-updated", onLocalEv);
    window.addEventListener("gept:sandbox-group-updated", onLocalEv);
    window.addEventListener("storage", onStorageEv);
    if (ch) ch.addEventListener("message", onMsg);

    return () => {
      window.removeEventListener("gept:coop-boggle-updated", onLocalEv);
      window.removeEventListener("gept:sandbox-group-updated", onLocalEv);
      window.removeEventListener("storage", onStorageEv);
      if (ch) ch.removeEventListener("message", onMsg);
    };
  }

  ensureServerTimeOffset(db);

  const connRef = db.ref(".info/connected");
  const onConn = (snap) => {
    onConnState?.(snap.val() === true ? "online" : "reconnecting");
  };
  connRef.on("value", onConn);

  const roomRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`);
  const onVal = (snap) => {
    onRoomUpdate(snap.exists() ? snap.val() : null);
  };
  roomRef.on("value", onVal, () => {
    onConnState?.("sandbox");
    const sb = getSandboxRootForTrade();
    onRoomUpdate(sb.groups?.[groupId]?.boggleRoom || null);
  });

  return () => {
    try { connRef.off("value", onConn); } catch {}
    try { roomRef.off("value", onVal); } catch {}
  };
}

/**
 * 登記自己在合作 Boggle 房間的在線狀態（離開或斷線自動清除）
 */
export function enterCoopBogglePresence(groupId, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId) return () => {};

  if (useSandbox(actor.uid) || !db) {
    const touch = () => {
      const sb = getSandboxRootForTrade();
      const room = sb.groups?.[groupId]?.boggleRoom;
      if (!room) return;
      room.online = room.online || {};
      room.online[actor.uid] = {
        uid: actor.uid,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
        lastSeen: Date.now()
      };
      // 順便清掉過期的離線紀錄
      const cutoff = Date.now() - PRESENCE_STALE_MS;
      Object.keys(room.online).forEach((k) => {
        if (Number(room.online[k]?.lastSeen || 0) < cutoff) delete room.online[k];
      });
      saveSandboxRootForTrade(sb);
      broadcastSandboxUpdate(groupId);
    };
    touch();
    const hb = setInterval(touch, 25000);

    return () => {
      clearInterval(hb);
      const sb = getSandboxRootForTrade();
      if (sb.groups?.[groupId]?.boggleRoom?.online?.[actor.uid]) {
        delete sb.groups[groupId].boggleRoom.online[actor.uid];
        saveSandboxRootForTrade(sb);
        broadcastSandboxUpdate(groupId);
      }
    };
  }

  const pRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom/online/${actor.uid}`);
  const payload = {
    uid: actor.uid,
    name: actor.name,
    avatarUrl: actor.avatarUrl,
    lastSeen: getServerNowMs()
  };
  try {
    pRef.onDisconnect().remove();
    pRef.set(payload).catch(() => {});
  } catch {}

  const hb = setInterval(() => {
    try { pRef.update({ lastSeen: getServerNowMs() }).catch(() => {}); } catch {}
  }, 30000);

  return () => {
    clearInterval(hb);
    try { pRef.remove().catch(() => {}); } catch {}
  };
}

/**
 * 老師／管理人限定：開啟一盤全新合作 Boggle
 */
export async function startNewCoopBoggleRoom(groupId, { letters, totalWords = 0, modeSeconds = 0 } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限老師或小組管理人可以開啟／更換合作盤面！");
  }
  const actor = getActor();
  const cleanLetters = String(letters || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (cleanLetters.length !== 9 && cleanLetters.length !== 16) {
    throw new Error("盤面格式異常（需為 9 格 3×3 或 16 格 4×4 英文字母）");
  }
  const boardSize = cleanLetters.length === 9 ? 3 : 4;

  const now = getServerNowMs();
  const sec = Math.max(0, Number(modeSeconds) || 0);
  const roomObj = {
    id: `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    size: boardSize,
    letters: cleanLetters,
    totalWords: Number(totalWords || 0),
    modeSeconds: sec,
    status: "playing",
    createdBy: actor.uid,
    createdByName: actor.name,
    createdAt: now,
    endAt: sec > 0 ? now + sec * 1000 : 0,
    found: {},
    online: {
      [actor.uid]: {
        uid: actor.uid,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
        lastSeen: now
      }
    },
    milestoneClaimed: {},
    lastEvent: {
      type: "started",
      actorName: actor.name,
      at: now
    }
  };

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    if (!sb.groups?.[groupId]) throw new Error("找不到小組資料");
    sb.groups[groupId].boggleRoom = roomObj;
    saveSandboxRootForTrade(sb);
    broadcastSandboxUpdate(groupId);
    return roomObj;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).set(roomObj);
  return roomObj;
}

/**
 * 搶先認領合作單字（同一個字全組只算 1 次，先搶先贏原子檢查！）
 */
export async function claimCoopBoggleWord(groupId, { wordUpper, score = 1 } = {}, db = getFirebaseDb()) {
  const actor = getActor();
  const key = String(wordUpper || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (!groupId || key.length < 3) return { ok: false, reason: "invalid" };

  const now = getServerNowMs();
  const entry = {
    word: key,
    uid: actor.uid,
    name: actor.name,
    score: Number(score || calcBoggleWordScore(key)),
    at: now
  };

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.boggleRoom;
    if (!room || room.status !== "playing") return { ok: false, reason: "closed" };
    room.found = room.found || {};
    if (room.found[key]) {
      return { ok: false, reason: "already_claimed", claimedBy: room.found[key] };
    }
    room.found[key] = entry;
    room.lastEvent = { type: "word", word: key, score: entry.score, actorUid: actor.uid, actorName: actor.name, at: now };
    saveSandboxRootForTrade(sb);
    broadcastSandboxUpdate(groupId);
    return { ok: true, entry };
  }

  const wordRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom/found/${key}`);
  let existingClaim = null;
  const tx = await wordRef.transaction((cur) => {
    if (cur) {
      existingClaim = cur;
      return; // 已被隊友搶先找到，中止寫入
    }
    return entry;
  });

  if (!tx.committed) {
    const snap = existingClaim || (await wordRef.once("value").catch(() => null))?.val();
    return { ok: false, reason: "already_claimed", claimedBy: snap || { name: "隊友" } };
  }

  db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom/lastEvent`).set({
    type: "word",
    word: key,
    score: entry.score,
    actorUid: actor.uid,
    actorName: actor.name,
    at: now
  }).catch(() => {});

  return { ok: true, entry };
}

/**
 * 結束本盤合作 Boggle 並同步戰報至小組動態牆
 */
export async function finishCoopBoggleRoom(groupId, { forceByTimeoutOrClear = false } = {}, db = getFirebaseDb()) {
  if (!forceByTimeoutOrClear && !canUserManageGroups()) {
    throw new Error("僅限老師或小組管理人可以提前結束本盤！");
  }
  const actor = getActor();
  const now = getServerNowMs();

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.boggleRoom;
    if (!room || room.status === "finished") return;
    room.status = "finished";
    room.finishedAt = now;
    saveSandboxRootForTrade(sb);
    const foundCnt = Object.keys(room.found || {}).length;
    await pushGroupFeed(groupId, {
      type: "daily_done",
      actorUid: actor.uid,
      actorName: "全組合作 Boggle",
      payload: { correct: foundCnt, total: Number(room.totalWords || foundCnt) }
    }, db);
    broadcastSandboxUpdate(groupId);
    return;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).update({
    status: "finished",
    finishedAt: now
  });
}

/**
 * 領取全組合作進度里程碑寶箱（25% / 50% / 80%，本局至少須貢獻 1 字才可領）
 */
export async function claimCoopMilestoneReward(groupId, pctKey, pts, db = getFirebaseDb()) {
  const actor = getActor();
  const tier = String(pctKey);

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.boggleRoom;
    if (!room) throw new Error("找不到進行中的合作盤面");
    const foundList = Object.values(room.found || {});
    const iContributed = foundList.some((f) => f.uid === actor.uid);
    if (!iContributed) throw new Error("本局至少要貢獻找到 1 個單字，才能領取團隊寶箱喔！");
    const curPct = room.totalWords > 0 ? Math.round((foundList.length / room.totalWords) * 100) : 0;
    if (curPct < Number(pctKey)) throw new Error(`全組進度尚未達到 ${pctKey}%！`);
    room.milestoneClaimed = room.milestoneClaimed || {};
    room.milestoneClaimed[tier] = room.milestoneClaimed[tier] || {};
    if (room.milestoneClaimed[tier][actor.uid]) throw new Error(`你已經領過 ${pctKey}% 寶箱囉！`);
    room.milestoneClaimed[tier][actor.uid] = Date.now();
    saveSandboxRootForTrade(sb);
    broadcastSandboxUpdate(groupId);
  } else {
    const ref = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom/milestoneClaimed/${tier}/${actor.uid}`);
    const snap = await ref.once("value");
    if (snap.exists()) throw new Error(`你已經領過 ${pctKey}% 寶箱囉！`);
    await ref.set(getServerNowMs());
  }

  if (window.UserStore?.updateProfile) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + Number(pts || 10);
    }, "group:boggleMilestone");
    window.forceSyncHeaderFromStore?.();
  }
  return Number(pts || 10);
}

/**
 * 本機沙盒測試專用：模擬同組隊友隨機挖出 1 個尚未被找到的單字，立即呈現多人即時合作動畫！
 */
export function simulateSandboxTeammateFind(groupId, board) {
  const actor = getActor();
  if (!groupId || !board || !useSandbox(actor.uid)) return null;
  const sb = getSandboxRootForTrade();
  const grp = sb.groups?.[groupId];
  const room = grp?.boggleRoom;
  if (!room || room.status !== "playing") return null;

  room.found = room.found || {};
  const unfound = [...board.solutionsMap.keys()].filter((w) => !room.found[w]);
  if (unfound.length === 0) return null;

  // 優先挑一個 3~6 字的常見單字
  const pick = unfound[Math.floor(Math.random() * Math.min(unfound.length, 30))];
  const otherMembers = Object.values(grp.members || {}).filter((m) => m.uid !== actor.uid);
  const teammate = otherMembers.length > 0
    ? otherMembers[Math.floor(Math.random() * otherMembers.length)]
    : { uid: "DEMO_AMY", name: "林小美 Amy", avatarUrl: "" };

  const now = Date.now();
  const entry = {
    word: pick,
    uid: teammate.uid,
    name: teammate.name || teammate.uid,
    score: calcBoggleWordScore(pick),
    at: now
  };
  room.found[pick] = entry;
  room.online = room.online || {};
  room.online[teammate.uid] = {
    uid: teammate.uid,
    name: teammate.name || teammate.uid,
    avatarUrl: teammate.avatarUrl || "",
    lastSeen: now
  };
  room.lastEvent = {
    type: "word",
    word: pick,
    score: entry.score,
    actorUid: teammate.uid,
    actorName: entry.name,
    at: now
  };
  saveSandboxRootForTrade(sb);
  broadcastSandboxUpdate(groupId);
  return entry;
}

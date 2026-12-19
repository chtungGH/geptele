// assets/js/groupBoggleStore.js?v=20261212c
// GEPT Oxford Club — 共學小組「合作 Boggle」純 Firebase RTDB 即時同步引擎
// 具備：.info/connected 連線燈、.info/serverTimeOffset 校時、transaction() 先搶先贏防重覆、onDisconnect() 在線偵測

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { canUserManageGroups, pushGroupFeed } from "./groupStore.js?v=20261219a";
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

let serverTimeOffsetMs = 0;
let offsetBound = false;

function getActor() {
  const snap = window.UserStore?.getState?.() || {};
  const uid = String(snap.userId || "").trim().toUpperCase();
  const p = snap.profile || {};
  const name = String(p.name || "").trim() || uid;
  const avatarUrl = String(p.avatarUrl || p.avatar || "").trim();
  return { uid, name, avatarUrl };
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

export function subscribeCoopBoggleRoom(groupId, onRoomUpdate, onConnState, db = getFirebaseDb()) {
  if (!groupId || typeof onRoomUpdate !== "function" || !db) return () => {};
  ensureServerTimeOffset(db);

  const connRef = db.ref(".info/connected");
  const onConn = (snap) => {
    if (typeof onConnState === "function") {
      onConnState(snap.val() === true ? "online" : "reconnecting");
    }
  };
  connRef.on("value", onConn);

  const roomRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`);
  const onVal = (snap) => {
    onRoomUpdate(snap.exists() ? snap.val() : null);
  };
  roomRef.on("value", onVal, (err) => {
    console.error("[CoopBoggle] subscribe error:", err);
  });

  return () => {
    try { connRef.off("value", onConn); } catch {}
    try { roomRef.off("value", onVal); } catch {}
  };
}

export function enterCoopBogglePresence(groupId, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId || !actor.uid || !db) return () => {};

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

export async function startNewCoopBoggleRoom(groupId, { letters, totalWords = 0, modeSeconds = 0 } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限管理者或老師可以開啟／更換合作盤面！");
  }
  if (!db) throw new Error("無法連線至 Firebase 雲端資料庫");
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

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).set(roomObj);
  return roomObj;
}

export async function claimCoopBoggleWord(groupId, { wordUpper, score = 1 } = {}, db = getFirebaseDb()) {
  const actor = getActor();
  const key = String(wordUpper || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (!groupId || key.length < 3 || !db) return { ok: false, reason: "invalid" };

  const now = getServerNowMs();
  const entry = {
    word: key,
    uid: actor.uid,
    name: actor.name,
    score: Number(score || calcBoggleWordScore(key)),
    at: now
  };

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

export async function finishCoopBoggleRoom(groupId, { forceByTimeoutOrClear = false } = {}, db = getFirebaseDb()) {
  if (!forceByTimeoutOrClear && !canUserManageGroups()) {
    throw new Error("僅限管理者或老師可以提前結束本盤！");
  }
  if (!db) return;
  const actor = getActor();
  const now = getServerNowMs();

  const roomSnap = await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).once("value");
  const roomVal = roomSnap.val();
  if (!roomVal || roomVal.status === "finished") return;

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).update({
    status: "finished",
    finishedAt: now
  });

  const foundCnt = Object.keys(roomVal.found || {}).length;
  await pushGroupFeed(groupId, {
    type: "daily_done",
    actorUid: actor.uid,
    actorName: "全組合作 Boggle",
    payload: { correct: foundCnt, total: Number(roomVal.totalWords || foundCnt) }
  }, db).catch(() => {});
}

export async function claimCoopMilestoneReward(groupId, pctKey, pts, db = getFirebaseDb()) {
  if (!db) throw new Error("無法連線至 Firebase 雲端資料庫");
  const actor = getActor();
  const tier = String(pctKey);

  const roomSnap = await db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom`).once("value");
  const room = roomSnap.val();
  if (!room) throw new Error("找不到進行中的合作盤面");
  const foundList = Object.values(room.found || {});
  if (!foundList.some((f) => f && f.uid === actor.uid)) {
    throw new Error("本局至少要貢獻找到 1 個單字，才能領取團隊寶箱喔！");
  }
  const curPct = room.totalWords > 0 ? Math.round((foundList.length / room.totalWords) * 100) : 0;
  if (curPct < Number(pctKey)) throw new Error(`全組進度尚未達到 ${pctKey}%！`);

  const ref = db.ref(`${DB_PATHS.GROUPS}/${groupId}/boggleRoom/milestoneClaimed/${tier}/${actor.uid}`);
  const tx = await ref.transaction((cur) => (cur ? undefined : getServerNowMs()));
  if (!tx.committed) throw new Error(`你已經領過 ${pctKey}% 寶箱囉！`);

  let actualPts = Number(pts || 10);
  if (window.UserStore?.awardPoints) {
    const res = await window.UserStore.awardPoints("coop", actualPts);
    actualPts = Number(res?.earnedPoints ?? 0);
    window.forceSyncHeaderFromStore?.();
  } else if (window.UserStore?.updateProfile) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + actualPts;
    }, "group:boggleMilestone");
    window.forceSyncHeaderFromStore?.();
  }
  return actualPts;
}

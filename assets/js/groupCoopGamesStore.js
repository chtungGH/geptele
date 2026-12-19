// assets/js/groupCoopGamesStore.js?v=20261212c
// GEPT Oxford Club — 共學小組「合作 Word Search（字海尋寶）」與「合作 Crossword（縱橫填字）」純 Firebase RTDB 同步引擎
// 具備：.info/connected 連線燈、.info/serverTimeOffset 校時、transaction() 先搶先贏防重覆、onDisconnect() 在線偵測

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { canUserManageGroups, pushGroupFeed } from "./groupStore.js?v=20261219a";

export const COOP_WS_REWARDS = { easy: 20, medium: 30, hard: 45 };
export const COOP_CW_REWARDS = { easy: 20, medium: 30, hard: 45 };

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

function ensureServerTimeOffset(db) {
  if (offsetBound || !db) return;
  offsetBound = true;
  try {
    db.ref(".info/serverTimeOffset").on("value", (snap) => {
      if (snap.exists()) serverTimeOffsetMs = Number(snap.val() || 0);
    });
  } catch {}
}

export function getCoopServerNowMs() {
  return Date.now() + serverTimeOffsetMs;
}

export function subscribeCoopGameRoom(groupId, roomKey, onRoomUpdate, onConnState, db = getFirebaseDb()) {
  if (!groupId || !roomKey || typeof onRoomUpdate !== "function" || !db) return () => {};
  ensureServerTimeOffset(db);

  const connRef = db.ref(".info/connected");
  const onConn = (snap) => {
    if (typeof onConnState === "function") {
      onConnState(snap.val() === true ? "online" : "reconnecting");
    }
  };
  connRef.on("value", onConn);

  const roomRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/${roomKey}`);
  const onVal = (snap) => {
    onRoomUpdate(snap.exists() ? snap.val() : null);
  };
  roomRef.on("value", onVal, (err) => {
    console.error(`[CoopGames:${roomKey}] subscribe error:`, err);
  });

  return () => {
    try { connRef.off("value", onConn); } catch {}
    try { roomRef.off("value", onVal); } catch {}
  };
}

export function enterCoopGamePresence(groupId, roomKey, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId || !roomKey || !actor.uid || !db) return () => {};

  const pRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/${roomKey}/online/${actor.uid}`);
  const payload = {
    uid: actor.uid,
    name: actor.name,
    avatarUrl: actor.avatarUrl,
    lastSeen: getCoopServerNowMs()
  };
  try {
    pRef.onDisconnect().remove();
    pRef.set(payload).catch(() => {});
  } catch {}

  const hb = setInterval(() => {
    try { pRef.update({ lastSeen: getCoopServerNowMs() }).catch(() => {}); } catch {}
  }, 30000);

  return () => {
    clearInterval(hb);
    try { pRef.remove().catch(() => {}); } catch {}
  };
}

// ============================================================================
// 1. 合作 Word Search（字海尋寶）
// ============================================================================

export async function startNewCoopWordSearchRoom(groupId, puzzle, { presetKey = "medium", libraryName = "全系統題庫" } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限管理者或老師可以開啟／更換合作字海盤面！");
  }
  if (!db) throw new Error("無法連線至 Firebase 雲端資料庫");
  if (!puzzle || !Array.isArray(puzzle.grid) || !Array.isArray(puzzle.placed) || puzzle.placed.length === 0) {
    throw new Error("盤面產生失敗，請確認題庫單字數量是否足夠！");
  }

  const actor = getActor();
  const now = getCoopServerNowMs();
  const gridFlat = puzzle.grid.map((row) => row.join("")).join("");
  const words = puzzle.placed.map((p, idx) => ({
    id: idx,
    word: p.word,
    upper: p.upper,
    zh: p.zh || "",
    pos: p.pos || "",
    wordId: p.item?._idKey || p.word || "",
    sr: p.start.r,
    sc: p.start.c,
    er: p.end.r,
    ec: p.end.c,
    color: p.color
  }));

  const roomObj = {
    id: `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    presetKey,
    size: puzzle.size,
    libraryName,
    rewardPts: COOP_WS_REWARDS[presetKey] || 25,
    gridFlat,
    words,
    status: "playing",
    createdBy: actor.uid,
    createdByName: actor.name,
    createdAt: now,
    found: {},
    online: {
      [actor.uid]: { uid: actor.uid, name: actor.name, avatarUrl: actor.avatarUrl, lastSeen: now }
    },
    rewardClaimed: {},
    lastEvent: { type: "started", actorName: actor.name, at: now }
  };

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).set(roomObj);
  return roomObj;
}

export async function claimCoopWordSearchWord(groupId, wordEntry, db = getFirebaseDb()) {
  if (!groupId || !wordEntry || !db) return { ok: false, reason: "INVALID" };
  const actor = getActor();
  const key = `w_${wordEntry.id}`;
  const now = getCoopServerNowMs();

  const record = {
    wordIdx: wordEntry.id,
    upper: wordEntry.upper,
    word: wordEntry.word,
    uid: actor.uid,
    name: actor.name,
    color: wordEntry.color,
    at: now
  };

  const slotRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom/found/${key}`);
  let existingFinder = "";
  const txRes = await slotRef.transaction((current) => {
    if (current !== null) {
      existingFinder = current?.name || "隊友";
      return undefined;
    }
    return record;
  });

  if (!txRes.committed) {
    return { ok: false, reason: "DUPLICATE", finderName: existingFinder || "隊友" };
  }

  const roomSnap = await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).once("value");
  const roomVal = roomSnap.val() || {};
  const totalWords = Array.isArray(roomVal.words) ? roomVal.words.length : Object.keys(roomVal.words || {}).length;
  const foundCount = Object.keys(roomVal.found || {}).length;
  const cleared = totalWords > 0 && foundCount >= totalWords;

  const patch = {
    lastEvent: {
      type: cleared ? "cleared" : "found",
      actorName: actor.name,
      word: wordEntry.upper,
      at: now
    }
  };
  if (cleared) {
    patch.status = "ended";
    patch.endedAt = now;
    patch.endedByName = actor.name;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).update(patch).catch(() => {});

  if (cleared) {
    await pushGroupFeed(groupId, {
      type: "daily_done",
      actorUid: actor.uid,
      actorName: "全組合作 Word Search",
      payload: { correct: foundCount, total: totalWords }
    }, db).catch(() => {});
  }
  return { ok: true, cleared, record };
}

export async function endCoopWordSearchRoom(groupId, db = getFirebaseDb()) {
  if (!canUserManageGroups()) throw new Error("僅限管理者或老師可以結算盤面！");
  if (!db) return;
  const actor = getActor();
  const now = getCoopServerNowMs();

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).update({
    status: "ended",
    endedAt: now,
    endedByName: actor.name,
    lastEvent: { type: "ended", actorName: actor.name, at: now }
  });
}

// ============================================================================
// 2. 合作 Crossword（縱橫填字・整字答對即鎖定助攻）
// ============================================================================

export async function startNewCoopCrosswordRoom(groupId, puzzle, { presetKey = "medium", libraryName = "全系統題庫" } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限管理者或老師可以開啟／更換合作填字盤面！");
  }
  if (!db) throw new Error("無法連線至 Firebase 雲端資料庫");
  if (!puzzle || !Array.isArray(puzzle.grid) || !Array.isArray(puzzle.placed) || puzzle.placed.length === 0) {
    throw new Error("填字盤面產生失敗，請確認題庫單字數量是否足夠！");
  }

  const actor = getActor();
  const now = getCoopServerNowMs();

  const givenKeys = [];
  for (let r = 0; r < puzzle.size; r++) {
    for (let c = 0; c < puzzle.size; c++) {
      const cell = puzzle.grid[r][c];
      if (cell && !cell.isBlank) givenKeys.push(`${r},${c}`);
    }
  }

  const words = puzzle.placed.map((p, idx) => ({
    id: idx,
    clueNum: p.clueNum || idx + 1,
    dir: p.dir,
    r: p.r,
    c: p.c,
    word: p.word,
    upper: p.upper,
    zh: p.zh || "",
    pos: p.pos || "",
    wordId: p.item?._idKey || p.word || ""
  }));

  const roomObj = {
    id: `cw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    presetKey,
    size: puzzle.size,
    libraryName,
    rewardPts: COOP_CW_REWARDS[presetKey] || 25,
    givenKeys,
    words,
    status: "playing",
    createdBy: actor.uid,
    createdByName: actor.name,
    createdAt: now,
    solved: {},
    online: {
      [actor.uid]: { uid: actor.uid, name: actor.name, avatarUrl: actor.avatarUrl, lastSeen: now }
    },
    rewardClaimed: {},
    lastEvent: { type: "started", actorName: actor.name, at: now }
  };

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).set(roomObj);
  return roomObj;
}

export async function claimCoopCrosswordWord(groupId, clueEntry, db = getFirebaseDb()) {
  if (!groupId || !clueEntry || !db) return { ok: false, reason: "INVALID" };
  const actor = getActor();
  const key = `c_${clueEntry.id}`;
  const now = getCoopServerNowMs();
  const clueLabel = `${clueEntry.dir === "H" ? "橫" : "直"} ${clueEntry.clueNum}`;

  const record = {
    wordIdx: clueEntry.id,
    clueLabel,
    upper: clueEntry.upper,
    word: clueEntry.word,
    uid: actor.uid,
    name: actor.name,
    at: now
  };

  const slotRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom/solved/${key}`);
  let existingFinder = "";
  const txRes = await slotRef.transaction((current) => {
    if (current !== null) {
      existingFinder = current?.name || "隊友";
      return undefined;
    }
    return record;
  });

  if (!txRes.committed) {
    return { ok: false, reason: "DUPLICATE", finderName: existingFinder || "隊友" };
  }

  const roomSnap = await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).once("value");
  const roomVal = roomSnap.val() || {};
  const totalWords = Array.isArray(roomVal.words) ? roomVal.words.length : Object.keys(roomVal.words || {}).length;
  const solvedCount = Object.keys(roomVal.solved || {}).length;
  const cleared = totalWords > 0 && solvedCount >= totalWords;

  const patch = {
    lastEvent: {
      type: cleared ? "cleared" : "solved",
      actorName: actor.name,
      clueLabel,
      word: clueEntry.upper,
      at: now
    }
  };
  if (cleared) {
    patch.status = "ended";
    patch.endedAt = now;
    patch.endedByName = actor.name;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).update(patch).catch(() => {});

  if (cleared) {
    await pushGroupFeed(groupId, {
      type: "daily_done",
      actorUid: actor.uid,
      actorName: "全組合作 Crossword",
      payload: { correct: solvedCount, total: totalWords }
    }, db).catch(() => {});
  }
  return { ok: true, cleared, record };
}

export async function endCoopCrosswordRoom(groupId, db = getFirebaseDb()) {
  if (!canUserManageGroups()) throw new Error("僅限管理者或老師可以結算盤面！");
  if (!db) return;
  const actor = getActor();
  const now = getCoopServerNowMs();

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).update({
    status: "ended",
    endedAt: now,
    endedByName: actor.name,
    lastEvent: { type: "ended", actorName: actor.name, at: now }
  });
}

// ============================================================================
// 3. 通關團隊獎勵領取 ＋ MVP 貢獻榜統計
// ============================================================================

export async function claimCoopClearReward(groupId, roomKey, rewardPts = 25, db = getFirebaseDb()) {
  if (!db) return { ok: false, reason: "NO_DB" };
  const actor = getActor();
  const pts = Math.max(5, Number(rewardPts || 25));

  const claimRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/${roomKey}/rewardClaimed/${actor.uid}`);
  const tx = await claimRef.transaction((cur) => (cur ? undefined : true));
  if (!tx.committed) return { ok: false, reason: "ALREADY" };

  let actualPts = pts;
  if (window.UserStore?.awardPoints) {
    const res = await window.UserStore.awardPoints("coop", pts).catch(() => null);
    if (res && typeof res.earnedPoints === "number") actualPts = res.earnedPoints;
    if (typeof window.forceSyncHeaderFromStore === "function") {
      window.forceSyncHeaderFromStore();
    }
  } else if (window.UserStore) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + pts;
    }).catch(() => {});
    if (typeof window.forceSyncHeaderFromStore === "function") {
      window.forceSyncHeaderFromStore();
    }
  }
  return { ok: true, pts: actualPts };
}

export function buildCoopContributorRank(entriesMap = {}) {
  const byUid = new Map();
  Object.values(entriesMap || {}).forEach((item) => {
    if (!item || !item.uid) return;
    const cur = byUid.get(item.uid) || { uid: item.uid, name: item.name || item.uid, count: 0, words: [] };
    cur.count += 1;
    cur.words.push(item.upper || item.word || "");
    byUid.set(item.uid, cur);
  });
  return [...byUid.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

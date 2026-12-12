// assets/js/groupCoopGamesStore.js?v=20261210q
// GEPT Oxford Club — 共學小組「合作 Word Search（字海尋寶）」與「合作 Crossword（縱橫填字）」即時同步引擎
// 支援：
// 1. Firebase RTDB 跨裝置即時同步（.info/connected 斷線燈、.info/serverTimeOffset 校時、transaction 先搶先贏防重覆、onDisconnect 在線偵測）
// 2. 本機／試用沙盒自動降級（BroadcastChannel 同瀏覽器多分頁即時同步 ＋ 模擬隊友解題體驗）

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { isTrialMode } from "./accessGate.js?v=20261212a";
import {
  isUsingLocalSandbox,
  getSandboxRootForTrade,
  saveSandboxRootForTrade,
  canUserManageGroups,
  pushGroupFeed
} from "./groupStore.js?v=20261212b";

const BROADCAST_CHANNEL_NAME = "gept_coop_games_sync_v1";
const PRESENCE_STALE_MS = 90 * 1000;

export const COOP_WS_REWARDS = { easy: 20, medium: 30, hard: 45 };
export const COOP_CW_REWARDS = { easy: 20, medium: 30, hard: 45 };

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

function broadcastSandboxRoom(groupId, roomKey) {
  try {
    window.dispatchEvent(new CustomEvent("gept:coop-game-updated", { detail: { groupId, roomKey } }));
    window.dispatchEvent(new CustomEvent("gept:sandbox-group-updated", { detail: { groupId } }));
  } catch {}
  try {
    getChannel()?.postMessage({ type: "coop_game_updated", groupId, roomKey, ts: Date.now() });
  } catch {}
}

/**
 * 通用房間訂閱器（roomKey: "wordSearchRoom" | "crosswordRoom"）
 */
export function subscribeCoopGameRoom(groupId, roomKey, onRoomUpdate, onConnState, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId || !roomKey || typeof onRoomUpdate !== "function") return () => {};
  const notifyConn = (st) => {
    if (typeof onConnState === "function") onConnState(st);
  };

  if (useSandbox(actor.uid) || !db) {
    notifyConn("sandbox");
    const emit = () => {
      const sb = getSandboxRootForTrade();
      const room = sb.groups?.[groupId]?.[roomKey] || null;
      onRoomUpdate(room ? JSON.parse(JSON.stringify(room)) : null);
    };
    emit();

    const onLocalEv = (e) => {
      const d = e?.detail || {};
      if ((!d.groupId || d.groupId === groupId) && (!d.roomKey || d.roomKey === roomKey)) emit();
    };
    const onStorageEv = (e) => {
      if (!e.key || e.key === "gept_groups_local_sandbox_v1") emit();
    };
    const ch = getChannel();
    const onMsg = (e) => {
      if (e?.data?.type === "coop_game_updated" && e.data.groupId === groupId && e.data.roomKey === roomKey) emit();
    };

    window.addEventListener("gept:coop-game-updated", onLocalEv);
    window.addEventListener("gept:sandbox-group-updated", onLocalEv);
    window.addEventListener("storage", onStorageEv);
    if (ch) ch.addEventListener("message", onMsg);

    return () => {
      window.removeEventListener("gept:coop-game-updated", onLocalEv);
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

  const roomRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/${roomKey}`);
  const onVal = (snap) => {
    onRoomUpdate(snap.exists() ? snap.val() : null);
  };
  roomRef.on("value", onVal, () => {
    onConnState?.("sandbox");
    const sb = getSandboxRootForTrade();
    onRoomUpdate(sb.groups?.[groupId]?.[roomKey] || null);
  });

  return () => {
    try { connRef.off("value", onConn); } catch {}
    try { roomRef.off("value", onVal); } catch {}
  };
}

/**
 * 通用在線狀態登記（離開或斷線自動清除）
 */
export function enterCoopGamePresence(groupId, roomKey, db = getFirebaseDb()) {
  const actor = getActor();
  if (!groupId || !roomKey) return () => {};

  if (useSandbox(actor.uid) || !db) {
    const touch = () => {
      const sb = getSandboxRootForTrade();
      const room = sb.groups?.[groupId]?.[roomKey];
      if (!room) return;
      room.online = room.online || {};
      room.online[actor.uid] = {
        uid: actor.uid,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
        lastSeen: Date.now()
      };
      const cutoff = Date.now() - PRESENCE_STALE_MS;
      Object.keys(room.online).forEach((k) => {
        if (Number(room.online[k]?.lastSeen || 0) < cutoff) delete room.online[k];
      });
      saveSandboxRootForTrade(sb);
      broadcastSandboxRoom(groupId, roomKey);
    };
    touch();
    const hb = setInterval(touch, 25000);
    return () => {
      clearInterval(hb);
      const sb = getSandboxRootForTrade();
      if (sb.groups?.[groupId]?.[roomKey]?.online?.[actor.uid]) {
        delete sb.groups[groupId][roomKey].online[actor.uid];
        saveSandboxRootForTrade(sb);
        broadcastSandboxRoom(groupId, roomKey);
      }
    };
  }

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
// 1. 合作 Word Search（字海尋寶）房間操作
// ============================================================================

export async function startNewCoopWordSearchRoom(groupId, puzzle, { presetKey = "medium", libraryName = "全系統題庫" } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限老師或小組管理人可以開啟／更換合作字海盤面！");
  }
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

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    if (!sb.groups?.[groupId]) throw new Error("找不到此共學小組");
    sb.groups[groupId].wordSearchRoom = roomObj;
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "wordSearchRoom");
    return roomObj;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).set(roomObj);
  return roomObj;
}

export async function claimCoopWordSearchWord(groupId, wordEntry, { overrideActor = null } = {}, db = getFirebaseDb()) {
  if (!groupId || !wordEntry) return { ok: false, reason: "INVALID" };
  const actor = overrideActor || getActor();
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

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.wordSearchRoom;
    if (!room || room.status !== "playing") return { ok: false, reason: "ENDED" };
    room.found = room.found || {};
    if (room.found[key]) {
      return { ok: false, reason: "DUPLICATE", finderName: room.found[key].name || "隊友" };
    }
    room.found[key] = record;
    const totalWords = Array.isArray(room.words) ? room.words.length : 0;
    const foundCount = Object.keys(room.found).length;
    const cleared = totalWords > 0 && foundCount >= totalWords;
    if (cleared) {
      room.status = "ended";
      room.endedAt = now;
      room.endedByName = actor.name;
    }
    room.lastEvent = {
      type: cleared ? "cleared" : "found",
      actorName: actor.name,
      word: wordEntry.upper,
      at: now
    };
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "wordSearchRoom");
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

  // 檢查是否全清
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
  if (!canUserManageGroups()) throw new Error("僅限老師或小組管理人可以結算盤面！");
  const actor = getActor();
  const now = getCoopServerNowMs();

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.wordSearchRoom;
    if (!room) return;
    room.status = "ended";
    room.endedAt = now;
    room.endedByName = actor.name;
    room.lastEvent = { type: "ended", actorName: actor.name, at: now };
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "wordSearchRoom");
    return;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/wordSearchRoom`).update({
    status: "ended",
    endedAt: now,
    endedByName: actor.name,
    lastEvent: { type: "ended", actorName: actor.name, at: now }
  });
}

// ============================================================================
// 2. 合作 Crossword（縱橫填字・整字答對即鎖定助攻）房間操作
// ============================================================================

export async function startNewCoopCrosswordRoom(groupId, puzzle, { presetKey = "medium", libraryName = "全系統題庫" } = {}, db = getFirebaseDb()) {
  if (!canUserManageGroups()) {
    throw new Error("僅限老師或小組管理人可以開啟／更換合作填字盤面！");
  }
  if (!puzzle || !Array.isArray(puzzle.grid) || !Array.isArray(puzzle.placed) || puzzle.placed.length === 0) {
    throw new Error("填字盤面產生失敗，請確認題庫單字數量是否足夠！");
  }

  const actor = getActor();
  const now = getCoopServerNowMs();

  // 記錄初始預填提示格
  const givenKeys = [];
  for (let r = 0; r < puzzle.size; r++) {
    for (let c = 0; c < puzzle.size; c++) {
      const cell = puzzle.grid[r][c];
      if (cell && !cell.isBlank) {
        givenKeys.push(`${r},${c}`);
      }
    }
  }

  const words = puzzle.placed.map((p, idx) => ({
    id: idx,
    clueNum: p.clueNum || idx + 1,
    dir: p.dir, // "H" | "V"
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

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    if (!sb.groups?.[groupId]) throw new Error("找不到此共學小組");
    sb.groups[groupId].crosswordRoom = roomObj;
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "crosswordRoom");
    return roomObj;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).set(roomObj);
  return roomObj;
}

export async function claimCoopCrosswordWord(groupId, clueEntry, { overrideActor = null } = {}, db = getFirebaseDb()) {
  if (!groupId || !clueEntry) return { ok: false, reason: "INVALID" };
  const actor = overrideActor || getActor();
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

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.crosswordRoom;
    if (!room || room.status !== "playing") return { ok: false, reason: "ENDED" };
    room.solved = room.solved || {};
    if (room.solved[key]) {
      return { ok: false, reason: "DUPLICATE", finderName: room.solved[key].name || "隊友" };
    }
    room.solved[key] = record;
    const totalWords = Array.isArray(room.words) ? room.words.length : 0;
    const solvedCount = Object.keys(room.solved).length;
    const cleared = totalWords > 0 && solvedCount >= totalWords;
    if (cleared) {
      room.status = "ended";
      room.endedAt = now;
      room.endedByName = actor.name;
    }
    room.lastEvent = {
      type: cleared ? "cleared" : "solved",
      actorName: actor.name,
      clueLabel,
      word: clueEntry.upper,
      at: now
    };
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "crosswordRoom");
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
  if (!canUserManageGroups()) throw new Error("僅限老師或小組管理人可以結算盤面！");
  const actor = getActor();
  const now = getCoopServerNowMs();

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.crosswordRoom;
    if (!room) return;
    room.status = "ended";
    room.endedAt = now;
    room.endedByName = actor.name;
    room.lastEvent = { type: "ended", actorName: actor.name, at: now };
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, "crosswordRoom");
    return;
  }

  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/crosswordRoom`).update({
    status: "ended",
    endedAt: now,
    endedByName: actor.name,
    lastEvent: { type: "ended", actorName: actor.name, at: now }
  });
}

// ============================================================================
// 3. 共用：通關團隊獎勵領取 ＋ MVP 貢獻榜統計
// ============================================================================

export async function claimCoopClearReward(groupId, roomKey, rewardPts = 25, db = getFirebaseDb()) {
  const actor = getActor();
  const pts = Math.max(5, Number(rewardPts || 25));

  if (useSandbox(actor.uid) || !db) {
    const sb = getSandboxRootForTrade();
    const room = sb.groups?.[groupId]?.[roomKey];
    if (!room) return { ok: false, reason: "NO_ROOM" };
    room.rewardClaimed = room.rewardClaimed || {};
    if (room.rewardClaimed[actor.uid]) return { ok: false, reason: "ALREADY" };
    room.rewardClaimed[actor.uid] = true;
    saveSandboxRootForTrade(sb);
    broadcastSandboxRoom(groupId, roomKey);
  } else {
    const claimRef = db.ref(`${DB_PATHS.GROUPS}/${groupId}/${roomKey}/rewardClaimed/${actor.uid}`);
    const tx = await claimRef.transaction((cur) => (cur ? undefined : true));
    if (!tx.committed) return { ok: false, reason: "ALREADY" };
  }

  if (window.UserStore) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + pts;
    }).catch(() => {});
    if (typeof window.forceSyncHeaderFromStore === "function") {
      window.forceSyncHeaderFromStore();
    }
  }
  return { ok: true, pts };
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

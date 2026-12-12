// assets/js/groupStore.js?v=20261210d
// GEPT Oxford Club 共學小組核心資料引擎（比照成語網站架構，獨立路徑 gept_groups，支援本機模擬沙盒自動降級）

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { isTrialMode } from "./accessGate.js?v=20261212a";
import { getWordText } from "./wordMastery.js?v=20261212a";

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const LOCAL_SANDBOX_KEY = "gept_groups_local_sandbox_v1";
const LOCAL_USER_GROUPS_PREFIX = "gept_user_groups_";
const SANDBOX_ROLE_KEY = "gept_groups_sandbox_role";
const ACTIVE_GROUP_KEY = "gept_active_group_id";

const MAX_GROUP_MEMBERS = 30;
const MAX_GROUPS_STUDENT = 1;
const MAX_GROUPS_MANAGER = 20;
const MAX_FEED_ITEMS = 40;
const MAX_DAILY_CHEERS_SENT = 3;
const CHEER_SENDER_PTS = 2;
const CHEER_RECEIVER_PTS = 3;
const MAX_DAILY_CHEER_RECV_PTS = 15;
const INVITE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const CHEER_PRESETS = [
  { key: "effort", icon: "💪", label: "你今天好努力！" },
  { key: "fire", icon: "🔥", label: "一起衝上第一名！" },
  { key: "star", icon: "🌟", label: "英文單字小達人就是你！" },
  { key: "book", icon: "📚", label: "明天也要一起背單字！" }
];

export const FEED_REACTION_PRESETS = [
  { key: "fire", icon: "🔥", label: "太強了" },
  { key: "clap", icon: "👏", label: "拍拍手" },
  { key: "star", icon: "🌟", label: "沾歐氣" },
  { key: "heart", icon: "❤️", label: "喜歡" },
  { key: "thumb", icon: "👍", label: "讚" }
];

let usingLocalSandbox = false;
let sandboxNoticeReason = "";
let cachedLicenseAccess = null;

function parseGroupRoleString(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "admin" || s === "管理者" || s === "管理員" || s === "管理人") return "admin";
  if (s === "teacher" || s === "老師" || s === "組長" || s === "導師") return "teacher";
  return "student";
}

/**
 * 讀取目前正式授權序號於 Firebase licenses/{uid} 的共學權限設定：
 * - 小組開通 (groupEnabled)
 * - 小組身分 (groupRole: admin / teacher / student)
 * - 小隊邀請碼 (defaultInviteCode)
 */
export async function resolveGroupLicenseAccess(db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const uid = actor.uid;

  // 試用帳號或本機開發環境維持沙盒全權限體驗
  if (isTrialMode() || isLocalDevHost() || !uid || uid === "50TEST" || uid === "GUEST") {
    const r = getSandboxPreviewRole();
    cachedLicenseAccess = {
      uid,
      isSandbox: true,
      groupEnabled: true,
      groupRole: r,
      defaultInviteCode: ""
    };
    return cachedLicenseAccess;
  }

  let groupEnabled = false;
  let groupRole = "student";
  let defaultInviteCode = "";

  if (db) {
    try {
      const snap = await db.ref(`${DB_PATHS.LICENSES}/${uid}`).once("value");
      if (snap.exists()) {
        const lic = snap.val() || {};
        const role = parseGroupRoleString(lic.groupRole);
        const explicitlyDisabled = lic.groupEnabled === false;
        const enabledByFlag = lic.groupEnabled === true || lic.isGroupAdmin === true || lic.betaGroups === true;
        groupEnabled = !explicitlyDisabled && enabledByFlag;
        groupRole = groupEnabled ? role : "student";
        defaultInviteCode = String(lic.defaultInviteCode || lic.groupInviteCode || "")
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 8);
      }
    } catch {}
  }

  cachedLicenseAccess = {
    uid,
    isSandbox: false,
    groupEnabled,
    groupRole,
    defaultInviteCode
  };
  return cachedLicenseAccess;
}

export function getCachedGroupLicenseAccess() {
  const uid = getCurrentActorIdentity().uid;
  if (cachedLicenseAccess && cachedLicenseAccess.uid === uid) return cachedLicenseAccess;
  if (isTrialMode() || isLocalDevHost() || !uid || uid === "50TEST" || uid === "GUEST") {
    return { uid, isSandbox: true, groupEnabled: true, groupRole: getSandboxPreviewRole(), defaultInviteCode: "" };
  }
  return { uid, isSandbox: false, groupEnabled: false, groupRole: "student", defaultInviteCode: "" };
}

export function getTaipeiDateParts(ms = Date.now()) {
  const dt = new Date(Number(ms || Date.now()) + TAIPEI_OFFSET_MS);
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
    dow: dt.getUTCDay()
  };
}

export function getTaipeiTodayKey(ms = Date.now()) {
  const { year, month, day } = getTaipeiDateParts(ms);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getTaipeiMonthKey(ms = Date.now()) {
  const { year, month } = getTaipeiDateParts(ms);
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function getTaipeiWeekKey(ms = Date.now()) {
  const dt = new Date(Number(ms || Date.now()) + TAIPEI_OFFSET_MS);
  const d = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSeededRng(seedStr) {
  let a = hashSeed(seedStr) || 1;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 每日同卷決定性抽題：同一個 groupId + dateKey 所有組員抽到完全相同的單字考卷
 */
export function pickDailyChallengeWords(bank = [], groupId = "", dateKey = getTaipeiTodayKey(), count = 10) {
  const safeCount = Math.max(4, Math.min(20, Math.round(Number(count) || 10)));
  const pool = (Array.isArray(bank) ? bank : []).filter((it) => it && it._idKey && getWordText(it));
  if (pool.length === 0) return [];
  const sorted = [...pool].sort((a, b) => String(a._idKey).localeCompare(String(b._idKey)));
  const rng = createSeededRng(`GEPT_DAILY::${groupId}::${dateKey}::${safeCount}`);
  const arr = [...sorted];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.min(safeCount, arr.length));
}

function isLocalDevHost() {
  if (typeof window === "undefined") return false;
  const h = String(window.location?.hostname || "").toLowerCase();
  return h === "127.0.0.1" || h === "localhost";
}

export function getSandboxPreviewRole() {
  try {
    const v = localStorage.getItem(SANDBOX_ROLE_KEY);
    if (v === "teacher" || v === "student") return v;
    return "admin";
  } catch {
    return "admin";
  }
}

export function setSandboxPreviewRole(role = "admin") {
  const safe = ["admin", "teacher", "student"].includes(role) ? role : "admin";
  try { localStorage.setItem(SANDBOX_ROLE_KEY, safe); } catch {}
  return safe;
}

export function canUserCreateGroup() {
  if (isUsingLocalSandbox()) return getSandboxPreviewRole() === "admin";
  const acc = getCachedGroupLicenseAccess();
  return Boolean(acc.groupEnabled && acc.groupRole === "admin");
}

export function canUserManageGroups() {
  if (isUsingLocalSandbox()) {
    const r = getSandboxPreviewRole();
    return r === "admin" || r === "teacher";
  }
  const acc = getCachedGroupLicenseAccess();
  return Boolean(acc.groupEnabled && (acc.groupRole === "admin" || acc.groupRole === "teacher"));
}

export function getCurrentMemberRoleKey() {
  if (canUserCreateGroup()) return "admin";
  if (canUserManageGroups()) return "teacher";
  return "member";
}

export function getMemberRoleLabel(role) {
  const r = String(role || "").toLowerCase();
  if (r === "admin") return "管理人";
  if (r === "teacher" || r === "leader") return "老師";
  return "";
}

export function getMaxGroupsForCurrentUser() {
  return canUserManageGroups() ? MAX_GROUPS_MANAGER : MAX_GROUPS_STUDENT;
}

export function isUsingLocalSandbox() {
  return usingLocalSandbox || isTrialMode() || isLocalDevHost();
}

export function getSandboxNoticeReason() {
  if (sandboxNoticeReason) return sandboxNoticeReason;
  if (isTrialMode()) return "試用體驗模式（本機共學沙盒，免設定雲端權限即可完整體驗全部共學功能）";
  return "本機預覽模式（共學資料安全保存在本機沙盒，可隨時切換管理人／老師／學生體驗）";
}

function getCurrentActorIdentity() {
  const snap = window.UserStore?.getState?.() || {};
  const uid = String(snap.userId || localStorage.getItem("boshen_license_key") || "50TEST").trim().toUpperCase();
  const p = snap.profile || {};
  const name = String(p.name || "").trim() || (uid === "50TEST" ? "試用學員" : uid);
  const avatarUrl = String(p.avatarUrl || p.avatar || "").trim();
  return { uid, name, avatarUrl };
}

function shouldUseSandbox(uid) {
  return usingLocalSandbox || isTrialMode() || isLocalDevHost() || !uid || uid === "50TEST" || uid === "GUEST";
}

function notifySandboxChanged() {
  try { window.dispatchEvent(new CustomEvent("gept:sandbox-group-updated")); } catch {}
}

function readSandboxRoot() {
  try {
    const raw = localStorage.getItem(LOCAL_SANDBOX_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        parsed.groups = parsed.groups || {};
        parsed.invites = parsed.invites || {};
        parsed.userGroups = parsed.userGroups || {};
        return parsed;
      }
    }
  } catch {}
  return { groups: {}, invites: {}, userGroups: {} };
}

function writeSandboxRoot(root) {
  try { localStorage.setItem(LOCAL_SANDBOX_KEY, JSON.stringify(root)); } catch {}
}

export function getSandboxRootForTrade() {
  return readSandboxRoot();
}

export function saveSandboxRootForTrade(root) {
  writeSandboxRoot(root);
}

function generateId(prefix = "grp") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateInviteCode() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)];
  }
  return code;
}

function appendFeedLocal(grp, ev) {
  grp.feed = grp.feed || {};
  const id = generateId("ev");
  grp.feed[id] = {
    id,
    type: ev.type || "activity",
    actorUid: ev.actorUid || "",
    actorName: ev.actorName || "組員",
    payload: ev.payload || {},
    reactions: {},
    createdAt: Date.now()
  };
  const keys = Object.keys(grp.feed).sort((a, b) => Number(grp.feed[b]?.createdAt || 0) - Number(grp.feed[a]?.createdAt || 0));
  if (keys.length > MAX_FEED_ITEMS) {
    keys.slice(MAX_FEED_ITEMS).forEach((k) => { delete grp.feed[k]; });
  }
}

export async function pushGroupFeed(groupId, ev, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (!groupId) return;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (!sb.groups[groupId]) return;
    appendFeedLocal(sb.groups[groupId], ev);
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return;
  }
  try {
    const id = generateId("ev");
    await db.ref(`${DB_PATHS.GROUPS}/${groupId}/feed/${id}`).set({
      id,
      type: ev.type || "activity",
      actorUid: ev.actorUid || actor.uid,
      actorName: ev.actorName || actor.name,
      payload: ev.payload || {},
      reactions: {},
      createdAt: Date.now()
    });
  } catch {
    usingLocalSandbox = true;
  }
}

export async function loadUserGroupIds(uid, db = getFirebaseDb()) {
  const cleanUid = String(uid || "50TEST").trim().toUpperCase();
  if (shouldUseSandbox(cleanUid) || !db) {
    const sb = readSandboxRoot();
    const list = sb.userGroups[cleanUid];
    return Array.isArray(list) ? list.filter((gid) => Boolean(sb.groups[gid])) : [];
  }
  try {
    const snap = await db.ref(`users/${cleanUid}/geptGroupIds`).once("value");
    if (snap.exists() && snap.val()) {
      const val = snap.val();
      const ids = Array.isArray(val) ? val : Object.keys(val).filter((k) => val[k]);
      try { localStorage.setItem(`${LOCAL_USER_GROUPS_PREFIX}${cleanUid}`, JSON.stringify(ids)); } catch {}
      return ids;
    }
    return [];
  } catch {
    usingLocalSandbox = true;
    sandboxNoticeReason = "Firebase 尚未開放共學節點規則，已自動啟用本機安全沙盒體驗";
    const sb = readSandboxRoot();
    return Array.isArray(sb.userGroups[cleanUid]) ? sb.userGroups[cleanUid] : [];
  }
}

export async function loadGroupSnapshot(groupId, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (!groupId) return null;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    return sb.groups[groupId] ? JSON.parse(JSON.stringify(sb.groups[groupId])) : null;
  }
  try {
    const snap = await db.ref(`${DB_PATHS.GROUPS}/${groupId}`).once("value");
    return snap.exists() ? snap.val() : null;
  } catch {
    usingLocalSandbox = true;
    const sb = readSandboxRoot();
    return sb.groups[groupId] ? JSON.parse(JSON.stringify(sb.groups[groupId])) : null;
  }
}

export function subscribeGroup(groupId, cb, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (!groupId || typeof cb !== "function") return () => {};
  if (shouldUseSandbox(actor.uid) || !db) {
    const emit = () => {
      const sb = readSandboxRoot();
      cb(sb.groups[groupId] ? JSON.parse(JSON.stringify(sb.groups[groupId])) : null);
    };
    emit();
    const handler = () => emit();
    window.addEventListener("gept:sandbox-group-updated", handler);
    return () => window.removeEventListener("gept:sandbox-group-updated", handler);
  }
  const ref = db.ref(`${DB_PATHS.GROUPS}/${groupId}`);
  const onVal = (snap) => cb(snap.exists() ? snap.val() : null);
  ref.on("value", onVal, () => {
    usingLocalSandbox = true;
    const sb = readSandboxRoot();
    cb(sb.groups[groupId] ? JSON.parse(JSON.stringify(sb.groups[groupId])) : null);
  });
  return () => { try { ref.off("value", onVal); } catch {} };
}

export async function createGroup({ name, desc = "", preferredInviteCode = "" } = {}, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const cleanName = String(name || "").trim().slice(0, 24);
  if (!cleanName) throw new Error("請輸入共學小組名稱");

  const now = Date.now();
  const groupId = generateId("grp");
  let inviteCode = String(preferredInviteCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (inviteCode.length < 4) {
    inviteCode = generateInviteCode();
  } else if (!shouldUseSandbox(actor.uid) && db) {
    try {
      const existing = await db.ref(`${DB_PATHS.GROUP_INVITES}/${inviteCode}`).once("value");
      if (existing.exists()) inviteCode = generateInviteCode();
    } catch {}
  }
  const wkKey = getTaipeiWeekKey(now);
  const moKey = getTaipeiMonthKey(now);

  const grpObj = {
    meta: {
      id: groupId,
      name: cleanName,
      desc: String(desc || "").trim().slice(0, 80),
      inviteCode,
      createdAt: now,
      createdBy: actor.uid,
      dailyQuestionCount: 10
    },
    announcement: null,
    members: {
      [actor.uid]: {
        uid: actor.uid,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
        role: getCurrentMemberRoleKey(),
        joinedAt: now,
        wishlist: []
      }
    },
    stats: {
      weekly: {
        [wkKey]: {
          totalCorrect: 0,
          goalTarget: 150,
          goalRewardPts: 50,
          goalClaimed: {},
          byMember: {},
          wrongCounts: {}
        }
      },
      monthly: {
        [moKey]: {
          byMember: {},
          wrongCounts: {}
        }
      }
    },
    dailyResults: {},
    quizzes: {},
    sharedPacks: {},
    cheers: {},
    trades: {},
    gifts: {},
    feed: {}
  };

  appendFeedLocal(grpObj, {
    type: "group_created",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: { groupName: cleanName }
  });

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    sb.groups[groupId] = grpObj;
    sb.invites[inviteCode] = groupId;
    sb.userGroups[actor.uid] = Array.from(new Set([...(sb.userGroups[actor.uid] || []), groupId]));
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return { groupId, inviteCode, group: grpObj };
  }

  try {
    await db.ref(`${DB_PATHS.GROUPS}/${groupId}`).set(grpObj);
    await db.ref(`${DB_PATHS.GROUP_INVITES}/${inviteCode}`).set(groupId);
    await db.ref(`users/${actor.uid}/geptGroupIds/${groupId}`).set(true);
    return { groupId, inviteCode, group: grpObj };
  } catch {
    usingLocalSandbox = true;
    const sb = readSandboxRoot();
    sb.groups[groupId] = grpObj;
    sb.invites[inviteCode] = groupId;
    sb.userGroups[actor.uid] = Array.from(new Set([...(sb.userGroups[actor.uid] || []), groupId]));
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return { groupId, inviteCode, group: grpObj };
  }
}

export async function joinGroupByInviteCode(rawCode, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const code = String(rawCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) throw new Error("請輸入正確的 6 碼小組邀請碼");

  const existingIds = await loadUserGroupIds(actor.uid, db);
  const maxAllowed = getMaxGroupsForCurrentUser();

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const gid = sb.invites[code];
    if (!gid || !sb.groups[gid]) throw new Error(`找不到邀請碼「${code}」對應的小組`);
    const grp = sb.groups[gid];
    if (!grp.members?.[actor.uid]) {
      if (existingIds.length >= maxAllowed) {
        throw new Error(`一般學員最多加入 ${maxAllowed} 個小組，請先退出原小組再加入新小組！`);
      }
      if (Object.keys(grp.members || {}).length >= MAX_GROUP_MEMBERS) {
        throw new Error(`本小組已達上限（${MAX_GROUP_MEMBERS} 人）`);
      }
      grp.members = grp.members || {};
      grp.members[actor.uid] = {
        uid: actor.uid,
        name: actor.name,
        avatarUrl: actor.avatarUrl,
        role: getCurrentMemberRoleKey(),
        joinedAt: Date.now(),
        wishlist: []
      };
      appendFeedLocal(grp, { type: "member_joined", actorUid: actor.uid, actorName: actor.name, payload: {} });
    }
    sb.userGroups[actor.uid] = Array.from(new Set([...(sb.userGroups[actor.uid] || []), gid]));
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return { groupId: gid, group: grp };
  }

  const snap = await db.ref(`${DB_PATHS.GROUP_INVITES}/${code}`).once("value");
  const gid = snap.exists() ? snap.val() : "";
  if (!gid) throw new Error(`找不到邀請碼「${code}」對應的小組`);
  const grp = await loadGroupSnapshot(gid, db);
  if (!grp) throw new Error("小組資料不存在");

  if (!grp.members?.[actor.uid]) {
    if (existingIds.length >= maxAllowed) {
      throw new Error(`一般學員最多加入 ${maxAllowed} 個小組，請先退出原小組再加入新小組！`);
    }
    await db.ref(`${DB_PATHS.GROUPS}/${gid}/members/${actor.uid}`).set({
      uid: actor.uid,
      name: actor.name,
      avatarUrl: actor.avatarUrl,
      role: getCurrentMemberRoleKey(),
      joinedAt: Date.now(),
      wishlist: []
    });
    await pushGroupFeed(gid, { type: "member_joined", actorUid: actor.uid, actorName: actor.name, payload: {} }, db);
  }
  await db.ref(`users/${actor.uid}/geptGroupIds/${gid}`).set(true);
  return { groupId: gid, group: grp };
}

export async function leaveGroup(groupId, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (!groupId) return;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (sb.groups[groupId]?.members?.[actor.uid]) {
      delete sb.groups[groupId].members[actor.uid];
    }
    sb.userGroups[actor.uid] = (sb.userGroups[actor.uid] || []).filter((id) => id !== groupId);
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/members/${actor.uid}`).remove().catch(() => {});
  await db.ref(`users/${actor.uid}/geptGroupIds/${groupId}`).remove().catch(() => {});
}

export async function saveLeaderAnnouncement(groupId, text, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const clean = String(text || "").trim().slice(0, 160);
  const ann = clean ? { text: clean, authorName: actor.name, updatedAt: Date.now() } : null;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (!sb.groups[groupId]) return;
    sb.groups[groupId].announcement = ann;
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/announcement`).set(ann);
}

export async function toggleFeedReaction(groupId, eventId, emojiKey, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (!groupId || !eventId || !emojiKey) return;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const ev = sb.groups[groupId]?.feed?.[eventId];
    if (!ev) return;
    ev.reactions = ev.reactions || {};
    ev.reactions[emojiKey] = ev.reactions[emojiKey] || {};
    if (ev.reactions[emojiKey][actor.uid]) delete ev.reactions[emojiKey][actor.uid];
    else ev.reactions[emojiKey][actor.uid] = actor.name;
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return;
  }
  const ref = db.ref(`${DB_PATHS.GROUPS}/${groupId}/feed/${eventId}/reactions/${emojiKey}/${actor.uid}`);
  const snap = await ref.once("value");
  if (snap.exists()) await ref.remove();
  else await ref.set(actor.name);
}

export async function updateWeeklyGoal(groupId, targetNum, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const wkKey = getTaipeiWeekKey();
  const safeTarget = Math.max(30, Math.min(2000, Math.round(Number(targetNum) || 150)));
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const grp = sb.groups[groupId];
    if (!grp) return;
    grp.stats = grp.stats || { weekly: {}, monthly: {} };
    grp.stats.weekly[wkKey] = grp.stats.weekly[wkKey] || { totalCorrect: 0, goalTarget: safeTarget, goalRewardPts: 50, goalClaimed: {}, byMember: {}, wrongCounts: {} };
    grp.stats.weekly[wkKey].goalTarget = safeTarget;
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/stats/weekly/${wkKey}/goalTarget`).set(safeTarget);
}

export async function claimWeeklyGoalReward(groupId, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const wkKey = getTaipeiWeekKey();
  const rewardPts = 50;
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const wk = sb.groups[groupId]?.stats?.weekly?.[wkKey];
    if (!wk) throw new Error("本週尚未有集氣資料");
    if (Number(wk.totalCorrect || 0) < Number(wk.goalTarget || 150)) {
      throw new Error("本週全組答對題數尚未達標，再接再厲！");
    }
    wk.goalClaimed = wk.goalClaimed || {};
    if (wk.goalClaimed[actor.uid]) throw new Error("你本週已經領過共同目標獎勵囉！");
    wk.goalClaimed[actor.uid] = Date.now();
    writeSandboxRoot(sb);
    notifySandboxChanged();
  } else {
    const ref = db.ref(`${DB_PATHS.GROUPS}/${groupId}/stats/weekly/${wkKey}/goalClaimed/${actor.uid}`);
    const snap = await ref.once("value");
    if (snap.exists()) throw new Error("你本週已經領過共同目標獎勵囉！");
    await ref.set(Date.now());
  }

  if (window.UserStore?.updateProfile) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + rewardPts;
    }, "group:weeklyGoal");
    window.forceSyncHeaderFromStore?.();
  }
  return rewardPts;
}

export async function sendPeerCheer(groupId, { targetUid, targetName, presetKey } = {}, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const today = getTaipeiTodayKey();
  const preset = CHEER_PRESETS.find((c) => c.key === presetKey) || CHEER_PRESETS[0];
  if (!targetUid || targetUid === actor.uid) throw new Error("請選擇一位隊友送出加油！");

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const grp = sb.groups[groupId];
    if (!grp) throw new Error("找不到小組");
    grp.cheers = grp.cheers || {};
    grp.cheers[today] = grp.cheers[today] || {};
    const todayList = Object.values(grp.cheers[today]);
    const mySent = todayList.filter((c) => c.fromUid === actor.uid);
    if (mySent.length >= MAX_DAILY_CHEERS_SENT) {
      throw new Error(`今日送出加油次數已達上限（${MAX_DAILY_CHEERS_SENT} 次），明天再幫大家加油！`);
    }
    if (mySent.some((c) => c.toUid === targetUid)) {
      throw new Error(`你今天已經幫 ${targetName} 加過油囉！`);
    }
    const cid = generateId("ch");
    grp.cheers[today][cid] = {
      id: cid,
      fromUid: actor.uid,
      fromName: actor.name,
      toUid: targetUid,
      toName: targetName || targetUid,
      icon: preset.icon,
      text: preset.label,
      claimed: false,
      createdAt: Date.now()
    };
    appendFeedLocal(grp, {
      type: "peer_cheer",
      actorUid: actor.uid,
      actorName: actor.name,
      payload: { targetUid, targetName, icon: preset.icon, text: preset.label }
    });
    writeSandboxRoot(sb);
    notifySandboxChanged();
  } else {
    const cid = generateId("ch");
    await db.ref(`${DB_PATHS.GROUPS}/${groupId}/cheers/${today}/${cid}`).set({
      id: cid,
      fromUid: actor.uid,
      fromName: actor.name,
      toUid: targetUid,
      toName: targetName || targetUid,
      icon: preset.icon,
      text: preset.label,
      claimed: false,
      createdAt: Date.now()
    });
    await pushGroupFeed(groupId, {
      type: "peer_cheer",
      actorUid: actor.uid,
      actorName: actor.name,
      payload: { targetUid, targetName, icon: preset.icon, text: preset.label }
    }, db);
  }

  if (window.UserStore?.updateProfile) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + CHEER_SENDER_PTS;
    }, "group:cheerSent");
    window.forceSyncHeaderFromStore?.();
  }
  return { senderPts: CHEER_SENDER_PTS, receiverPts: CHEER_RECEIVER_PTS, maxRecvPts: MAX_DAILY_CHEER_RECV_PTS };
}

export async function publishGroupQuiz(groupId, { title, wordIds = [], dueDate = "" } = {}, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const cleanTitle = String(title || "").trim().slice(0, 32);
  if (!cleanTitle) throw new Error("請輸入小考試題庫名稱");
  if (!Array.isArray(wordIds) || wordIds.length < 4) throw new Error("每份小考至少需要 4 個單字");

  const qid = generateId("qz");
  const quizObj = {
    id: qid,
    title: cleanTitle,
    wordIds: Array.from(new Set(wordIds)).slice(0, 30),
    dueDate: String(dueDate || "").trim(),
    createdBy: actor.name,
    createdAt: Date.now(),
    results: {}
  };

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const grp = sb.groups[groupId];
    if (!grp) throw new Error("找不到小組");
    grp.quizzes = grp.quizzes || {};
    grp.quizzes[qid] = quizObj;
    appendFeedLocal(grp, {
      type: "quiz_published",
      actorUid: actor.uid,
      actorName: actor.name,
      payload: { title: cleanTitle, count: quizObj.wordIds.length }
    });
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return quizObj;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/quizzes/${qid}`).set(quizObj);
  await pushGroupFeed(groupId, {
    type: "quiz_published",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: { title: cleanTitle, count: quizObj.wordIds.length }
  }, db);
  return quizObj;
}

export async function deleteGroupQuiz(groupId, quizId, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (sb.groups[groupId]?.quizzes?.[quizId]) {
      delete sb.groups[groupId].quizzes[quizId];
      writeSandboxRoot(sb);
      notifySandboxChanged();
    }
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/quizzes/${quizId}`).remove();
}

export async function publishGroupLibraryPack(groupId, { title, note = "", wordIds = [] } = {}, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const cleanTitle = String(title || "").trim().slice(0, 28);
  if (!cleanTitle) throw new Error("請輸入共享單字包名稱");
  if (!Array.isArray(wordIds) || wordIds.length === 0) throw new Error("請至少加入 1 個單字");

  const pid = generateId("pk");
  const packObj = {
    id: pid,
    title: cleanTitle,
    note: String(note || "").trim().slice(0, 80),
    wordIds: Array.from(new Set(wordIds)).slice(0, 100),
    createdBy: actor.name,
    createdAt: Date.now()
  };

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const grp = sb.groups[groupId];
    if (!grp) throw new Error("找不到小組");
    grp.sharedPacks = grp.sharedPacks || {};
    grp.sharedPacks[pid] = packObj;
    appendFeedLocal(grp, {
      type: "pack_shared",
      actorUid: actor.uid,
      actorName: actor.name,
      payload: { title: cleanTitle, count: packObj.wordIds.length }
    });
    writeSandboxRoot(sb);
    notifySandboxChanged();
    return packObj;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/sharedPacks/${pid}`).set(packObj);
  await pushGroupFeed(groupId, {
    type: "pack_shared",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: { title: cleanTitle, count: packObj.wordIds.length }
  }, db);
  return packObj;
}

export async function deleteGroupLibraryPack(groupId, packId, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (sb.groups[groupId]?.sharedPacks?.[packId]) {
      delete sb.groups[groupId].sharedPacks[packId];
      writeSandboxRoot(sb);
      notifySandboxChanged();
    }
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/sharedPacks/${packId}`).remove();
}

export async function recordGroupQuizStats(groupId, {
  type = "daily", // "daily" | "quiz" | "wrong"
  quizId = "",
  quizTitle = "",
  answered = 0,
  correct = 0,
  wrongWordIds = [],
  earnedPoints = 0
} = {}, db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const now = Date.now();
  const today = getTaipeiTodayKey(now);
  const wkKey = getTaipeiWeekKey(now);
  const moKey = getTaipeiMonthKey(now);
  const scorePct = answered > 0 ? Math.round((correct / answered) * 100) : 0;

  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    const grp = sb.groups[groupId];
    if (!grp) return;

    grp.stats = grp.stats || { weekly: {}, monthly: {} };
    grp.stats.weekly = grp.stats.weekly || {};
    grp.stats.monthly = grp.stats.monthly || {};
    grp.stats.weekly[wkKey] = grp.stats.weekly[wkKey] || { totalCorrect: 0, goalTarget: 150, goalRewardPts: 50, goalClaimed: {}, byMember: {}, wrongCounts: {} };
    grp.stats.monthly[moKey] = grp.stats.monthly[moKey] || { byMember: {}, wrongCounts: {} };

    const wk = grp.stats.weekly[wkKey];
    const mo = grp.stats.monthly[moKey];
    wk.byMember = wk.byMember || {};
    mo.byMember = mo.byMember || {};
    wk.wrongCounts = wk.wrongCounts || {};
    mo.wrongCounts = mo.wrongCounts || {};

    const prevTotal = Number(wk.totalCorrect || 0);
    wk.totalCorrect = prevTotal + correct;

    const addMem = (bucket) => {
      const cur = bucket[actor.uid] || { answered: 0, correct: 0, points: 0, sessions: 0 };
      cur.answered = Number(cur.answered || 0) + answered;
      cur.correct = Number(cur.correct || 0) + correct;
      cur.points = Number(cur.points || 0) + earnedPoints;
      cur.sessions = Number(cur.sessions || 0) + 1;
      bucket[actor.uid] = cur;
    };
    addMem(wk.byMember);
    addMem(mo.byMember);

    (wrongWordIds || []).forEach((wid) => {
      if (!wid) return;
      wk.wrongCounts[wid] = Number(wk.wrongCounts[wid] || 0) + 1;
      mo.wrongCounts[wid] = Number(mo.wrongCounts[wid] || 0) + 1;
    });

    if (type === "daily") {
      grp.dailyResults = grp.dailyResults || {};
      grp.dailyResults[today] = grp.dailyResults[today] || {};
      grp.dailyResults[today][actor.uid] = {
        uid: actor.uid,
        name: actor.name,
        correct,
        total: answered,
        score: scorePct,
        finishedAt: now
      };
      appendFeedLocal(grp, {
        type: "daily_done",
        actorUid: actor.uid,
        actorName: actor.name,
        payload: { correct, total: answered, score: scorePct }
      });
    } else if (type === "quiz" && quizId && grp.quizzes?.[quizId]) {
      const q = grp.quizzes[quizId];
      q.results = q.results || {};
      const prev = q.results[actor.uid];
      q.results[actor.uid] = {
        uid: actor.uid,
        name: actor.name,
        bestScore: prev ? Math.max(Number(prev.bestScore || 0), scorePct) : scorePct,
        lastScore: scorePct,
        attempts: Number(prev?.attempts || 0) + 1,
        updatedAt: now
      };
      appendFeedLocal(grp, {
        type: "quiz_done",
        actorUid: actor.uid,
        actorName: actor.name,
        payload: { title: quizTitle || q.title, score: scorePct }
      });
    }

    if (prevTotal < Number(wk.goalTarget || 150) && wk.totalCorrect >= Number(wk.goalTarget || 150)) {
      appendFeedLocal(grp, {
        type: "goal_reached",
        actorUid: actor.uid,
        actorName: actor.name,
        payload: { target: Number(wk.goalTarget || 150) }
      });
    }

    writeSandboxRoot(sb);
    notifySandboxChanged();
  }

  if (earnedPoints > 0 && window.UserStore?.updateProfile) {
    await window.UserStore.updateProfile((p) => {
      p.points = Number(p.points || 0) + earnedPoints;
      p.practiceStats = p.practiceStats || {};
      p.practiceStats.totalCount = Number(p.practiceStats.totalCount || 0) + 1;
    }, "group:quiz");
    window.forceSyncHeaderFromStore?.();
  }
}

export async function updateMemberWishlist(groupId, wishlist = [], db = getFirebaseDb()) {
  const actor = getCurrentActorIdentity();
  const clean = Array.from(new Set((wishlist || []).filter(Boolean))).slice(0, 6);
  if (shouldUseSandbox(actor.uid) || !db) {
    const sb = readSandboxRoot();
    if (sb.groups[groupId]?.members?.[actor.uid]) {
      sb.groups[groupId].members[actor.uid].wishlist = clean;
      writeSandboxRoot(sb);
      notifySandboxChanged();
    }
    return;
  }
  await db.ref(`${DB_PATHS.GROUPS}/${groupId}/members/${actor.uid}/wishlist`).set(clean);
}

/**
 * 本機沙盒體驗專用：一鍵加入 2 位模擬隊友（含週月戰績、高頻錯題與卡牌掛單）
 */
export function seedDemoSandboxTeammates(groupId, cardsMeta = {}, wordBank = []) {
  const actor = getCurrentActorIdentity();
  if (!groupId || !shouldUseSandbox(actor.uid)) return false;
  const sb = readSandboxRoot();
  const grp = sb.groups[groupId];
  if (!grp) return false;

  const now = Date.now();
  const wkKey = getTaipeiWeekKey(now);
  const moKey = getTaipeiMonthKey(now);
  const allCards = Object.values(cardsMeta || {});
  const pick1 = allCards[0]?.id ? [allCards[0].id] : [];
  const pick2 = allCards[1]?.id ? [allCards[1].id] : [];

  grp.members = grp.members || {};
  const demos = [
    { uid: "DEMO_AMY", name: "林小美 Amy", avatarUrl: "", role: "member", joinedAt: now - 86400000 * 2, wishlist: pick1 },
    { uid: "DEMO_LEO", name: "陳小豪 Leo", avatarUrl: "", role: "member", joinedAt: now - 86400000, wishlist: pick2 }
  ];
  demos.forEach((d) => { if (!grp.members[d.uid]) grp.members[d.uid] = d; });

  grp.stats = grp.stats || { weekly: {}, monthly: {} };
  grp.stats.weekly[wkKey] = grp.stats.weekly[wkKey] || { totalCorrect: 0, goalTarget: 150, goalRewardPts: 50, goalClaimed: {}, byMember: {}, wrongCounts: {} };
  grp.stats.monthly[moKey] = grp.stats.monthly[moKey] || { byMember: {}, wrongCounts: {} };

  const wk = grp.stats.weekly[wkKey];
  const mo = grp.stats.monthly[moKey];
  wk.byMember = wk.byMember || {};
  mo.byMember = mo.byMember || {};
  wk.wrongCounts = wk.wrongCounts || {};
  mo.wrongCounts = mo.wrongCounts || {};

  if (!wk.byMember.DEMO_AMY) {
    wk.byMember.DEMO_AMY = { answered: 40, correct: 36, points: 120, sessions: 4 };
    wk.totalCorrect = Number(wk.totalCorrect || 0) + 36;
  }
  if (!wk.byMember.DEMO_LEO) {
    wk.byMember.DEMO_LEO = { answered: 30, correct: 25, points: 85, sessions: 3 };
    wk.totalCorrect = Number(wk.totalCorrect || 0) + 25;
  }
  if (!mo.byMember.DEMO_AMY) mo.byMember.DEMO_AMY = { answered: 100, correct: 91, points: 290, sessions: 10 };
  if (!mo.byMember.DEMO_LEO) mo.byMember.DEMO_LEO = { answered: 70, correct: 59, points: 195, sessions: 7 };

  // 加入幾題範例小組高頻錯題
  if (Object.keys(wk.wrongCounts).length === 0 && Array.isArray(wordBank) && wordBank.length >= 6) {
    wordBank.slice(0, 6).forEach((w, idx) => {
      if (w?._idKey) {
        wk.wrongCounts[w._idKey] = 4 - Math.floor(idx / 2);
        mo.wrongCounts[w._idKey] = 5 - Math.floor(idx / 2);
      }
    });
  }

  // 掛 1 筆示範換卡單
  grp.trades = grp.trades || {};
  if (Object.keys(grp.trades).length === 0 && allCards.length >= 1) {
    const offer = allCards[0];
    const tid = generateId("tr");
    grp.trades[tid] = {
      id: tid,
      status: "open",
      fromUid: "DEMO_AMY",
      fromName: "林小美 Amy",
      offerCardId: offer.id,
      offerCardName: offer.name || offer.id,
      offerCategory: offer.category || "精選",
      offerRarity: String(offer.rarity || "N").toUpperCase(),
      offerImageUrl: offer.imageUrl || "",
      wantCardId: "__ANY_SAME_RARITY__",
      wantCardName: "任一張重複卡（不指定）",
      createdAt: now - 120000
    };
  }

  appendFeedLocal(grp, {
    type: "member_joined",
    actorUid: "DEMO_AMY",
    actorName: "林小美 Amy、陳小豪 Leo",
    payload: {}
  });

  writeSandboxRoot(sb);
  notifySandboxChanged();
  return true;
}

export function getSavedActiveGroupId() {
  try { return localStorage.getItem(ACTIVE_GROUP_KEY) || ""; } catch { return ""; }
}
export function setSavedActiveGroupId(gid) {
  try { localStorage.setItem(ACTIVE_GROUP_KEY, String(gid || "")); } catch {}
}

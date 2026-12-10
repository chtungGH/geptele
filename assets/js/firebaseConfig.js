// assets/js/firebaseConfig.js?v=20261210d
// 玩轉 GEPT 英檢初級學院 — 集中式 Firebase 連線設定、向下相容路徑常數與英文語音工具

import "https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js";
import "https://www.gstatic.com/firebasejs/9.23.0/firebase-database-compat.js";

export {
  SPEECH_ACCENTS,
  SPEECH_RATE_OPTIONS,
  DEFAULT_SPEECH_RATE,
  SLOW_SPEECH_RATE,
  getSpeechAccent,
  setSpeechAccent,
  getSpeechRate,
  setSpeechRate,
  formatRateLabel,
  getAutoSpeakDefault,
  setAutoSpeakDefault,
  onSpeechSettingsChange,
  getSpeechRateKey,
  setSpeechRateKey,
  getSpeechRateValue,
  speakEnglish,
  stopEnglishSpeech,
  renderSpeakBtnHtml,
  renderRateSelectHtml,
  initGlobalEnglishSpeech
} from "./englishSpeech.js?v=20261210d";

export const FIREBASE_CONFIG = {
  databaseURL: "https://chtreadingcompre-default-rtdb.firebaseio.com/"
};

export const DB_URL = FIREBASE_CONFIG.databaseURL;
export const TRIAL_LICENSE_ID = "50TEST";
export const LINE_SUPPORT_ID = "@787ubyzm";
export const LINE_SUPPORT_URL = "https://line.me/R/ti/p/@787ubyzm";
export const FEEDBACK_FORM_URL = "https://forms.gle/23usNkzubcJpwBT3A";

// 100% 沿用既有 GEPT Firebase RTDB 節點，確保舊帳號與資料零損毀
export const DB_PATHS = {
  WORD_BASIC: "GEPT_Core_Basic",
  WORD_SENTENCES: "GEPT_Core_Sentences",
  READING_QUIZZES: "reading_quizzes",
  ANNOUNCEMENTS: "announcements",
  RULES: "game_config/rules",
  LICENSES: "licenses",
  USERS: "users",
  CARDS_META: "cards_meta",
  AVATARS: "avatars",
  FEEDBACK: "user_feedback",
  META_VERSIONS: "meta/versions",
  GROUPS: "gept_groups",
  GROUP_INVITES: "gept_group_invites"
};

let dbInstance = null;

export function getFirebaseDb() {
  if (dbInstance) return dbInstance;
  if (typeof window === "undefined" || !window.firebase) return null;
  if (!window.firebase.apps.length) {
    window.firebase.initializeApp(FIREBASE_CONFIG);
  }
  dbInstance = window.firebase.database();
  return dbInstance;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeUrl(raw) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/^(https?:\/\/|\/|\.\/|\.\.\/)/i.test(val)) {
    return val;
  }
  return "";
}

export function normalizeImageUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";
  const m = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/(.+)$/i);
  if (m) {
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
  }
  return sanitizeUrl(url);
}

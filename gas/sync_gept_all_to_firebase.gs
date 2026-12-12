/**
 * gas/sync_gept_all_to_firebase.gs
 * 玩轉 GEPT 英檢學院（GEPT Oxford Club）— 完整版 Google Sheets → Firebase Realtime Database 同步中心
 *
 * 100% 對齊目前 GEPT 線上 Firebase 實際結構（chtreadingcompre-default-rtdb.firebaseio.com）：
 * 1. 授權管制           → licenses/{序號}（逐筆 PATCH，雙寫相容 buyer/buyerNote、maxDevices/maxdevice，
 *                         完整支援 截止日期/小隊邀請碼/小組開通/小組身分，絕不覆寫線上裝置 activeSessions、卡牌與積點）
 * 2. 核心單字與例句     → GEPT_Core_Basic/{id} ＋ GEPT_Core_Sentences/{id}（分批 PATCH 防逾時）
 * 3. 克漏字閱讀測驗     → reading_quizzes/{quiz_id}
 * 4. 系統公告           → announcements/{id}
 * 5. 計分與商城規則     → game_config/rules/{key}
 * 6. 卡牌圖鑑           → cards_meta/{id}
 * 7. 頭像清單           → avatars/{id}
 * 8. 版本號自動更新     → meta/versions/*（讓前端本機快取即時感知新版）
 * 9. 營運工具           → 雲端回寫試算表、單一序號補點、每日自動到期停用、每日 Google Drive 自動備份（30 天滾動保留）
 *
 * 使用方式：
 * 1. 開啟 GEPT Google 試算表 →「擴充功能」→「Apps Script」
 * 2. 將本檔整份貼入 Code.gs 並儲存（Ctrl+S）
 * 3. （若有鎖寫入規則）於 Apps Script「專案設定 → 指令碼屬性」新增 FIREBASE_SECRET（資料庫密鑰）
 * 4. 重新整理試算表，頂部會出現「🔥 GEPT 學院同步中心」選單
 * 5. 第一次使用請先點「🔍 檢查工作表對應與欄位診斷」，確認全部工作表自動配對無誤即可開始使用！
 */

const FIREBASE_DB_URL = "https://chtreadingcompre-default-rtdb.firebaseio.com";
// 建議將密鑰填在 Apps Script「專案設定 → 指令碼屬性 → FIREBASE_SECRET」，日後換新版程式碼不需重填
const FIREBASE_SECRET_INLINE = "";
const BACKUP_FOLDER_NAME = "GEPT_Firebase_Backups";
const BACKUP_KEEP_DAYS = 30;

// 工作表名稱自動偵測清單（會優先比對名稱，找不到再依第一列欄位自動辨識；也可直接把您實際的工作表名放第一位）
const SHEET_MATCHERS = {
  LICENSE: {
    label: "授權管制",
    names: ["授權管制", "GEPT_Account", "Licenses", "licenses", "Account", "帳號管理"],
    requiredHeaders: ["序號", "狀況"]
  },
  WORDS_BASIC: {
    label: "GEPT 核心單字庫",
    names: ["GEPT_Core_Basic", "GEPT_Core", "GEPT單字", "核心單字", "單字庫", "Words", "Vocabulary"],
    requiredHeaders: ["word", "zh"]
  },
  WORDS_SENTENCES: {
    label: "GEPT 例句庫（若與單字同表會自動共用）",
    names: ["GEPT_Core_Sentences", "GEPT例句", "生活情境句", "Sentences"],
    requiredHeaders: ["sen1", "sen_zh1"]
  },
  READING: {
    label: "克漏字閱讀測驗",
    names: ["reading_quizzes", "GEPT_Reading", "閱讀測驗", "克漏字閱讀", "Reading"],
    requiredHeaders: ["quiz_id", "essay"]
  },
  ANNOUNCEMENTS: {
    label: "系統公告",
    names: ["announcements", "GEPT_News", "公告", "系統公告", "最新消息", "News"],
    requiredHeaders: ["title", "content"]
  },
  RULES: {
    label: "計分與商城規則",
    names: ["game_config_rules", "GEPT_Rules", "計分規則", "遊戲規則", "規則設定", "Rules"],
    requiredHeaders: ["key", "points"]
  },
  CARDS: {
    label: "卡牌圖鑑",
    names: ["cards_meta", "GEPT_Cards", "卡牌圖鑑", "卡牌", "Cards"],
    requiredHeaders: ["name", "rarity", "imageUrl"]
  },
  AVATARS: {
    label: "頭像清單",
    names: ["avatars", "GEPT_Avatar", "頭像", "頭像清單", "Avatar", "Avatars"],
    requiredHeaders: ["AvatarName", "imageUrl"]
  }
};

// ============================================================================
// 0. 選單與工具函式
// ============================================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("🔥 GEPT 學院同步中心")
    .addItem("🔍 檢查工作表對應與欄位診斷", "diagnoseSheetMapping")
    .addSeparator()
    .addItem("⚡ 增量同步：授權管制（只傳新增／指定列）...", "syncLicensesIncremental")
    .addItem("⚡ 增量同步：核心單字與例句（只傳新增／指定列）...", "syncWordsIncremental")
    .addItem("⚡ 增量同步：閱讀測驗（只傳新增／指定列）...", "syncReadingIncremental")
    .addSeparator()
    .addItem("1. 完整同步：授權管制 → licenses（保護裝置與積點）", "syncLicensesAll")
    .addItem("2. 完整同步：核心單字與例句 → GEPT_Core_Basic／Sentences", "syncWordsAll")
    .addItem("3. 完整同步：閱讀測驗 → reading_quizzes", "syncReadingAll")
    .addItem("4. 同步公告 → announcements", "syncAnnouncements")
    .addItem("5. 同步計分規則 → game_config/rules", "syncRules")
    .addItem("6. 同步卡牌圖鑑 → cards_meta", "syncCards")
    .addItem("7. 同步頭像清單 → avatars", "syncAvatars")
    .addSeparator()
    .addItem("📥 從雲端回寫「積點／登入日期／連續天數」到授權管制表", "pullUsageBackToLicenseSheet")
    .addItem("🎁 指定單一序號補點／設定積點...", "adjustSingleUserPoints")
    .addItem("⏳ 立即檢查並停用已到期序號", "autoExpireLicensesManual")
    .addItem("⏰ 啟用每日凌晨 00:05 自動到期停用", "setupDailyAutoExpireTrigger")
    .addSeparator()
    .addItem("💾 立即備份雲端資料到 Google Drive（licenses＋users＋gept_groups）", "backupFirebaseToDriveManual")
    .addItem("⏰ 啟用每日凌晨 3 點自動雲端備份", "setupDailyBackupTrigger")
    .addToUi();
}

function getFirebaseSecret_() {
  try {
    const prop = PropertiesService.getScriptProperties().getProperty("FIREBASE_SECRET");
    if (prop && String(prop).trim()) return String(prop).trim();
  } catch (e) {}
  return String(FIREBASE_SECRET_INLINE || "").trim();
}

function fbRequest_(path, method, payload, extraQuery) {
  const cleanPath = String(path || "").replace(/^\/+/, "");
  const secret = getFirebaseSecret_();
  const qParts = [];
  if (extraQuery) qParts.push(String(extraQuery).replace(/^[?&]+/, ""));
  if (secret) qParts.push("auth=" + encodeURIComponent(secret));
  const queryStr = qParts.length > 0 ? "?" + qParts.join("&") : "";
  const url = FIREBASE_DB_URL + "/" + cleanPath + ".json" + queryStr;

  const options = {
    method: method || "get",
    contentType: "application/json",
    muteHttpExceptions: true
  };
  if (payload !== undefined) {
    options.payload = JSON.stringify(payload);
  }
  const res = UrlFetchApp.fetch(url, options);
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    const hint = (code === 401 && !secret)
      ? "\n👉 請於 Apps Script「專案設定 → 指令碼屬性」新增 FIREBASE_SECRET（Firebase 資料庫密鑰）。"
      : "";
    throw new Error("Firebase " + String(method || "get").toUpperCase() + " /" + cleanPath + " 失敗 (" + code + "): " + res.getContentText() + hint);
  }
  return res.getContentText();
}

function fbGetKeysShallow_(path) {
  try {
    const raw = fbRequest_(path, "get", undefined, "shallow=true");
    const obj = JSON.parse(raw || "null");
    return obj && typeof obj === "object" ? obj : {};
  } catch (e) {
    return {};
  }
}

function chunkPatch_(basePath, mapObj, chunkSize) {
  const keys = Object.keys(mapObj);
  const step = chunkSize || 200;
  for (let i = 0; i < keys.length; i += step) {
    const slice = {};
    for (let j = i; j < Math.min(i + step, keys.length); j++) {
      const k = keys[j];
      slice[k] = mapObj[k];
    }
    fbRequest_(basePath, "patch", slice);
  }
}

function bumpMetaVersion_(keys) {
  const patch = {};
  const now = Date.now();
  (Array.isArray(keys) ? keys : [keys]).forEach(function (k) {
    if (k) patch[k] = now;
  });
  try {
    fbRequest_("meta/versions", "patch", patch);
  } catch (e) {
    Logger.log("bumpMetaVersion_ skipped: " + e.message);
  }
}

function safeKey_(raw) {
  return String(raw === null || raw === undefined ? "" : raw).trim().replace(/[.#$\[\]\/]/g, "_");
}

function pickField_(rowObj, candidates, fallback) {
  for (let i = 0; i < candidates.length; i++) {
    const k = candidates[i];
    if (rowObj[k] !== undefined && rowObj[k] !== null && String(rowObj[k]).trim() !== "") {
      return rowObj[k];
    }
  }
  return fallback !== undefined ? fallback : "";
}

function formatDateYmd_(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  if (Object.prototype.toString.call(raw) === "[object Date]" && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, "Asia/Taipei", "yyyy-MM-dd");
  }
  const s = String(raw).trim();
  if (!s) return "";
  const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (!m) return "";
  return m[1] + "-" + String(Number(m[2])).padStart(2, "0") + "-" + String(Number(m[3])).padStart(2, "0");
}

function parseBool_(raw, defaultVal) {
  if (raw === true || raw === false) return raw;
  const s = String(raw === null || raw === undefined ? "" : raw).trim().toLowerCase();
  if (!s) return Boolean(defaultVal);
  return s === "true" || s === "1" || s === "y" || s === "yes" || s === "是" || s === "啟用" || s === "開通";
}

function parseGroupRole_(raw) {
  const s = String(raw === null || raw === undefined ? "" : raw).trim().toLowerCase();
  if (s === "管理者" || s === "管理員" || s === "管理人" || s === "admin") return "admin";
  if (s === "老師" || s === "組長" || s === "導師" || s === "teacher") return "teacher";
  return "student";
}

function getSheetHeaders_(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol <= 0 || sheet.getLastRow() <= 0) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h || "").trim(); });
}

function findSheetByMatcher_(matcherKey, optional) {
  const cfg = SHEET_MATCHERS[matcherKey];
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. 優先比對工作表名稱
  for (let i = 0; i < cfg.names.length; i++) {
    const sh = ss.getSheetByName(cfg.names[i]);
    if (sh) return sh;
  }

  // 2. 依第一列欄位特徵自動偵測
  const allSheets = ss.getSheets();
  for (let i = 0; i < allSheets.length; i++) {
    const sh = allSheets[i];
    const headersLower = getSheetHeaders_(sh).map(function (h) { return h.toLowerCase(); });
    const allHit = cfg.requiredHeaders.every(function (req) {
      return headersLower.indexOf(req.toLowerCase()) >= 0;
    });
    if (allHit) return sh;
  }

  if (optional) return null;
  throw new Error("找不到「" + cfg.label + "」工作表！請確認工作表名稱（預期：" + cfg.names.join(" / ") + "）或第一列標題欄。");
}

function readSheetObjects_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(function (h) { return String(h || "").trim(); });
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(function (c) { return String(c || "").trim() === ""; })) continue;
    const obj = { _sheetRow: i + 1 };
    for (let j = 0; j < headers.length; j++) {
      if (headers[j]) obj[headers[j]] = row[j];
    }
    rows.push(obj);
  }
  return rows;
}

function filterRowsByRangeExpr_(rows, rawInput, remoteKeyMap, getKeyFn) {
  const expr = String(rawInput || "").trim().toUpperCase();
  if (!expr || expr === "NEW") {
    return rows.filter(function (r) {
      const k = getKeyFn(r);
      return k && !remoteKeyMap[k];
    });
  }
  const m = expr.match(/^(\d+)\s*[-~～]\s*(\d+)$/);
  if (m) {
    const s = Math.min(Number(m[1]), Number(m[2]));
    const e = Math.max(Number(m[1]), Number(m[2]));
    return rows.filter(function (r) { return r._sheetRow >= s && r._sheetRow <= e; });
  }
  if (/^\d+$/.test(expr)) {
    const s = Number(expr);
    return rows.filter(function (r) { return r._sheetRow >= s; });
  }
  throw new Error("範圍格式不正確！請輸入 NEW、起始列號（如 5）或列號區間（如 2-10）。");
}

/**
 * 🔍 檢查工作表對應與欄位診斷
 */
function diagnoseSheetMapping() {
  const lines = ["📋 GEPT 試算表工作表自動配對結果：\n"];
  Object.keys(SHEET_MATCHERS).forEach(function (k) {
    const cfg = SHEET_MATCHERS[k];
    const sh = findSheetByMatcher_(k, true);
    if (sh) {
      const headers = getSheetHeaders_(sh);
      lines.push("✅ " + cfg.label + " → 「" + sh.getName() + "」（" + Math.max(0, sh.getLastRow() - 1) + " 列｜欄位：" + headers.slice(0, 8).join(", ") + (headers.length > 8 ? "..." : "") + "）");
    } else {
      lines.push("⚠️ " + cfg.label + " → 未偵測到（若未使用此表可忽略）");
    }
  });
  const hasSecret = Boolean(getFirebaseSecret_());
  lines.push("\n🔑 FIREBASE_SECRET 指令碼屬性：" + (hasSecret ? "已設定" : "未設定（若 Firebase Rules 允許無密鑰寫入可不設；遇 401 再設定）"));
  SpreadsheetApp.getUi().alert(lines.join("\n"));
}

// ============================================================================
// 1. 授權管制 → licenses/{序號}（完整對齊您的 12 欄＋安全保護機制）
// ============================================================================

function buildLicensePatchPayload_(r, existingRemote) {
  const id = safeKey_(String(pickField_(r, ["序號", "key", "ID"], "")).toUpperCase());
  if (!id) return null;

  const buyer = String(pickField_(r, ["買家備註", "買家", "buyer", "name"], "")).trim();
  const maxDev = Number(pickField_(r, ["允許裝置數", "maxDevices", "maxdevice"], 2)) || 2;
  const status = String(pickField_(r, ["狀況", "狀態", "status"], "未啟用")).trim();
  const expireDate = formatDateYmd_(pickField_(r, ["截止日期", "到期日", "expireDate"], ""));
  const rawInvite = pickField_(r, ["小隊邀請碼", "小組邀請碼", "defaultInviteCode"], "");
  const defaultInviteCode = String(rawInvite || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const groupEnabled = parseBool_(pickField_(r, ["小組開通", "groupEnabled"], ""), false);
  const groupRole = parseGroupRole_(pickField_(r, ["小組身分", "小組身份", "groupRole"], ""));

  // 雙寫相容舊版 (buyer / maxDevices / key) 與新版 (buyerNote / maxdevice / group*)
  const payload = {
    key: id,
    buyer: buyer,
    buyerNote: buyer,
    maxDevices: maxDev,
    maxdevice: maxDev,
    status: status,
    expireDate: expireDate,
    defaultInviteCode: defaultInviteCode,
    groupEnabled: groupEnabled,
    groupRole: groupRole,
    isGroupAdmin: Boolean(groupEnabled && (groupRole === "admin" || groupRole === "teacher"))
  };

  // 若雲端還沒有名字，帶入買家備註作為預設暱稱（絕不蓋掉學員自己改過的名字）
  if (buyer && (!existingRemote || !existingRemote.name)) {
    payload.name = buyer;
  }

  // 若雲端還沒有建立基本欄位，補上預設值（已存在則保護不覆蓋！）
  if (!existingRemote || existingRemote.blueCrystal === undefined) payload.blueCrystal = 0;
  if (!existingRemote || existingRemote.lastLoginDate === undefined) payload.lastLoginDate = formatDateYmd_(r["最後登入日期"]);
  if (!existingRemote || existingRemote.latestLoginDate === undefined) payload.latestLoginDate = formatDateYmd_(r["最新登入日期"]);
  if (!existingRemote || existingRemote.streak === undefined) payload.streak = Number(r["連續登入天數"] || 0) || 0;

  // 積點保護：記錄 initialPoints；只有雲端尚無 coins 時才補寫 coins，避免把學員答題累積的點數洗回試算表舊值
  const rawPts = String(r["積點"] === null || r["積點"] === undefined ? "" : r["積點"]).trim();
  const initPts = Number(rawPts);
  if (rawPts !== "" && !isNaN(initPts)) {
    payload.initialPoints = initPts;
    if (!existingRemote || existingRemote.coins === undefined || existingRemote.coins === null) {
      payload.coins = initPts;
    }
  }

  return { id: id, payload: payload };
}

function readExistingLicensesMap_() {
  try {
    const raw = fbRequest_("licenses", "get");
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function syncLicensesAll() {
  const sheet = findSheetByMatcher_("LICENSE");
  const rows = readSheetObjects_(sheet).filter(function (r) { return String(pickField_(r, ["序號", "key"], "")).trim(); });
  if (rows.length === 0) {
    SpreadsheetApp.getUi().alert("⚠️ 授權管制表目前沒有有效序號資料。");
    return;
  }

  const existingAll = readExistingLicensesMap_();
  let count = 0;
  rows.forEach(function (r) {
    const id = safeKey_(String(pickField_(r, ["序號", "key"], "")).toUpperCase());
    const built = buildLicensePatchPayload_(r, existingAll[id] || null);
    if (!built) return;
    fbRequest_("licenses/" + built.id, "patch", built.payload);
    count++;
  });

  SpreadsheetApp.getUi().alert(
    "✅ 已安全同步 " + count + " 筆授權序號至 licenses！\n\n" +
    "已更新：買家備註 (buyer/buyerNote)、允許裝置數、狀況、截止日期、小隊邀請碼、小組開通、小組身分。\n" +
    "已保護：線上裝置心跳 (activeSessions)、卡牌收藏與既有積點皆完整保留！"
  );
}

function syncLicensesIncremental() {
  const ui = SpreadsheetApp.getUi();
  const sheet = findSheetByMatcher_("LICENSE");
  const rows = readSheetObjects_(sheet).filter(function (r) { return String(pickField_(r, ["序號", "key"], "")).trim(); });
  if (rows.length === 0) {
    ui.alert("⚠️ 授權管制表目前沒有有效序號資料。");
    return;
  }

  const existingAll = readExistingLicensesMap_();
  const missing = rows.filter(function (r) { return !existingAll[safeKey_(String(pickField_(r, ["序號", "key"], "")).toUpperCase())]; });
  const lastRow = rows[rows.length - 1];

  const prompt = ui.prompt(
    "⚡ 增量同步授權管制",
    "試算表共 " + rows.length + " 筆序號（雲端尚未建立：" + missing.length + " 筆）。\n" +
    "請輸入同步範圍：\n" +
    "• NEW ＝ 只開通雲端尚未建立的新序號\n" +
    "• 2-" + lastRow._sheetRow + " ＝ 同步指定列區間\n" +
    "• 單一列號（如 " + lastRow._sheetRow + "）＝ 從該列同步至最後一列",
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;

  const targets = filterRowsByRangeExpr_(rows, prompt.getResponseText(), existingAll, function (r) {
    return safeKey_(String(pickField_(r, ["序號", "key"], "")).toUpperCase());
  });
  if (targets.length === 0) {
    ui.alert("ℹ️ 該範圍沒有需要同步的序號。");
    return;
  }

  let count = 0;
  targets.forEach(function (r) {
    const id = safeKey_(String(pickField_(r, ["序號", "key"], "")).toUpperCase());
    const built = buildLicensePatchPayload_(r, existingAll[id] || null);
    if (!built) return;
    fbRequest_("licenses/" + built.id, "patch", built.payload);
    count++;
  });
  ui.alert("✅ 增量同步授權完成！本次更新 " + count + " 筆序號。");
}

/**
 * 📥 從雲端回寫「積點／最後登入日期／最新登入日期／連續登入天數」回授權管制表
 */
function pullUsageBackToLicenseSheet() {
  const sheet = findSheetByMatcher_("LICENSE");
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return;

  const headers = values[0].map(function (h) { return String(h || "").trim(); });
  const idCol = headers.indexOf("序號");
  const ptsCol = headers.indexOf("積點");
  const lastCol = headers.indexOf("最後登入日期");
  const latestCol = headers.indexOf("最新登入日期");
  const streakCol = headers.indexOf("連續登入天數");
  if (idCol < 0) throw new Error("授權管制表缺少「序號」欄位");

  const licenses = readExistingLicensesMap_();
  let users = {};
  try { users = JSON.parse(fbRequest_("users", "get") || "{}") || {}; } catch (e) {}

  let updated = 0;
  for (let i = 1; i < values.length; i++) {
    const id = safeKey_(String(values[i][idCol] || "").toUpperCase());
    if (!id) continue;
    const lic = licenses[id] || {};
    const usr = (users[id] && users[id].profile) ? users[id].profile : {};

    const pts = usr.points !== undefined ? Number(usr.points) : (lic.coins !== undefined ? Number(lic.coins) : null);
    const latestDate = usr.lastCheckinDate || lic.latestLoginDate || lic.lastCheckinDate || "";
    const streak = usr.streak !== undefined ? Number(usr.streak) : (lic.streak !== undefined ? Number(lic.streak) : null);

    if (ptsCol >= 0 && pts !== null && !isNaN(pts)) sheet.getRange(i + 1, ptsCol + 1).setValue(pts);
    if (latestCol >= 0 && latestDate) sheet.getRange(i + 1, latestCol + 1).setValue(latestDate);
    if (lastCol >= 0 && lic.lastLoginDate) sheet.getRange(i + 1, lastCol + 1).setValue(lic.lastLoginDate);
    if (streakCol >= 0 && streak !== null && !isNaN(streak)) sheet.getRange(i + 1, streakCol + 1).setValue(streak);
    updated++;
  }
  SpreadsheetApp.getUi().alert("📥 已從雲端回寫 " + updated + " 筆帳號的積點與登入狀態！");
}

/**
 * 🎁 指定單一序號手動補點／設定積點（同時更新 licenses/{id}/coins 與 users/{id}/profile/points）
 */
function adjustSingleUserPoints() {
  const ui = SpreadsheetApp.getUi();
  const p1 = ui.prompt("🎁 補點／設定積點（步驟 1/2）", "請輸入授權序號（例如 CHTUNG2016 或 BRYSON2016）：", ui.ButtonSet.OK_CANCEL);
  if (p1.getSelectedButton() !== ui.Button.OK) return;
  const id = safeKey_(String(p1.getResponseText() || "").toUpperCase());
  if (!id) return;

  const lic = JSON.parse(fbRequest_("licenses/" + id, "get") || "null") || {};
  const usr = JSON.parse(fbRequest_("users/" + id + "/profile", "get") || "null") || {};
  const curPts = Number(usr.points !== undefined ? usr.points : (lic.coins || 0));

  const p2 = ui.prompt(
    "🎁 調整 " + id + " 的積點（步驟 2/2）",
    "目前雲端積點：" + curPts + " pts\n" +
    "• 輸入 +500 或 -100 ＝ 加減點數\n" +
    "• 輸入 9999 ＝ 直接設為 9999 點",
    ui.ButtonSet.OK_CANCEL
  );
  if (p2.getSelectedButton() !== ui.Button.OK) return;

  const expr = String(p2.getResponseText() || "").trim();
  let nextPts = curPts;
  if (/^[+-]\d+$/.test(expr)) nextPts = Math.max(0, curPts + Number(expr));
  else if (/^\d+$/.test(expr)) nextPts = Number(expr);
  else { ui.alert("⚠️ 格式不正確"); return; }

  fbRequest_("licenses/" + id, "patch", { coins: nextPts });
  fbRequest_("users/" + id + "/profile", "patch", { points: nextPts, updatedAt: Date.now() });
  ui.alert("✅ 已將 " + id + " 的積點更新為 " + nextPts + " pts！");
}

/**
 * ⏳ 自動掃描並停用已到期序號（截止日期 < 今日台灣日期）
 */
function autoExpireLicenses_(silent) {
  const sheet = findSheetByMatcher_("LICENSE");
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return;

  const headers = values[0].map(function (h) { return String(h || "").trim(); });
  const idCol = headers.indexOf("序號");
  const statusCol = headers.indexOf("狀況");
  const expireCol = headers.indexOf("截止日期");
  if (idCol < 0 || statusCol < 0 || expireCol < 0) return;

  const todayStr = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
  const expiredIds = [];

  for (let i = 1; i < values.length; i++) {
    const id = safeKey_(String(values[i][idCol] || "").toUpperCase());
    if (!id || id === "50TEST") continue;
    if (String(values[i][statusCol] || "").trim() !== "啟用") continue;
    const expStr = formatDateYmd_(values[i][expireCol]);
    if (!expStr) continue;
    if (todayStr > expStr) {
      sheet.getRange(i + 1, statusCol + 1).setValue("已到期");
      fbRequest_("licenses/" + id, "patch", { status: "已到期", expireDate: expStr });
      expiredIds.push(id + "（" + expStr + "）");
    }
  }

  if (!silent) {
    SpreadsheetApp.getUi().alert(
      expiredIds.length > 0
        ? "⏳ 已停用 " + expiredIds.length + " 筆到期序號（今日 " + todayStr + "）：\n" + expiredIds.join("\n")
        : "✅ 目前沒有已到期的啟用中序號（今日 " + todayStr + "）。"
    );
  }
}

function autoExpireLicensesManual() { autoExpireLicenses_(false); }
function autoExpireLicensesDaily() { autoExpireLicenses_(true); }

function setupDailyAutoExpireTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "autoExpireLicensesDaily") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("autoExpireLicensesDaily").timeBased().everyDays(1).atHour(0).nearMinute(5).create();
  SpreadsheetApp.getUi().alert("⏰ 已設定每日凌晨 00:05 自動檢查並停用到期序號！");
}

// ============================================================================
// 2. GEPT 核心單字與例句 → GEPT_Core_Basic/{id} ＋ GEPT_Core_Sentences/{id}
// ============================================================================

function buildWordPayloads_(r, fallbackIdx) {
  const word = String(pickField_(r, ["word", "Word", "英文", "單字"], "")).trim();
  if (!word) return null;
  const rawId = pickField_(r, ["id", "ID", "編號"], fallbackIdx + 1);
  const numId = Number(rawId);
  const idKey = safeKey_(rawId);

  const basicObj = {
    id: !isNaN(numId) && String(rawId).trim() !== "" ? numId : idKey,
    word: word,
    pos: String(pickField_(r, ["pos", "POS", "詞性"], "")).trim(),
    zh: String(pickField_(r, ["zh", "ZH", "中文", "中文釋義", "意思"], "")).trim(),
    level: Number(pickField_(r, ["level", "Level", "等級"], 1)) || 1,
    topic: String(pickField_(r, ["topic", "Topic", "主題"], "")).trim(),
    tags: String(pickField_(r, ["tags", "Tags", "標籤"], "")).trim(),
    collocation: String(pickField_(r, ["collocation", "Collocation", "搭配詞"], "")).trim(),
    derivatives: String(pickField_(r, ["derivatives", "Derivatives", "衍生字"], "")).trim()
  };

  let senObj = null;
  const hasAnySen = ["sen1", "sen2", "sen3", "sen4", "sen5"].some(function (k) {
    return String(r[k] || "").trim().length > 0;
  });
  if (hasAnySen) {
    senObj = {
      sen1: String(r["sen1"] || "").trim(),
      sen2: String(r["sen2"] || "").trim(),
      sen3: String(r["sen3"] || "").trim(),
      sen4: String(r["sen4"] || "").trim(),
      sen5: String(r["sen5"] || "").trim(),
      sen_zh1: String(r["sen_zh1"] || "").trim(),
      sen_zh2: String(r["sen_zh2"] || "").trim(),
      sen_zh3: String(r["sen_zh3"] || "").trim(),
      sen_zh4: String(r["sen_zh4"] || "").trim(),
      sen_zh5: String(r["sen_zh5"] || "").trim()
    };
  }
  return { idKey: idKey, basicObj: basicObj, senObj: senObj };
}

function syncWordsRows_(rows) {
  const basicMap = {};
  const senMap = {};
  rows.forEach(function (r, idx) {
    const built = buildWordPayloads_(r, idx);
    if (!built) return;
    basicMap[built.idKey] = built.basicObj;
    if (built.senObj) senMap[built.idKey] = built.senObj;
  });

  // 若另有獨立的 GEPT_Core_Sentences 工作表，也一併讀取補入
  const sepSenSheet = findSheetByMatcher_("WORDS_SENTENCES", true);
  if (sepSenSheet) {
    const basicSheet = findSheetByMatcher_("WORDS_BASIC");
    if (sepSenSheet.getSheetId() !== basicSheet.getSheetId()) {
      const targetIdSet = {};
      Object.keys(basicMap).forEach(function (k) { targetIdSet[k] = true; });
      readSheetObjects_(sepSenSheet).forEach(function (sr, idx) {
        const k = safeKey_(pickField_(sr, ["id", "ID", "編號"], idx + 1));
        if (!k || (Object.keys(targetIdSet).length > 0 && !targetIdSet[k])) return;
        senMap[k] = {
          sen1: String(sr["sen1"] || "").trim(),
          sen2: String(sr["sen2"] || "").trim(),
          sen3: String(sr["sen3"] || "").trim(),
          sen4: String(sr["sen4"] || "").trim(),
          sen5: String(sr["sen5"] || "").trim(),
          sen_zh1: String(sr["sen_zh1"] || "").trim(),
          sen_zh2: String(sr["sen_zh2"] || "").trim(),
          sen_zh3: String(sr["sen_zh3"] || "").trim(),
          sen_zh4: String(sr["sen_zh4"] || "").trim(),
          sen_zh5: String(sr["sen_zh5"] || "").trim()
        };
      });
    }
  }

  const basicCount = Object.keys(basicMap).length;
  const senCount = Object.keys(senMap).length;
  if (basicCount > 0) chunkPatch_("GEPT_Core_Basic", basicMap, 250);
  if (senCount > 0) chunkPatch_("GEPT_Core_Sentences", senMap, 200);
  bumpMetaVersion_("words");
  return { basicCount: basicCount, senCount: senCount };
}

function syncWordsAll() {
  const sheet = findSheetByMatcher_("WORDS_BASIC");
  const rows = readSheetObjects_(sheet);
  const res = syncWordsRows_(rows);
  SpreadsheetApp.getUi().alert("✅ 核心單字庫同步完成！\nGEPT_Core_Basic：" + res.basicCount + " 字\nGEPT_Core_Sentences：" + res.senCount + " 筆例句組");
}

function syncWordsIncremental() {
  const ui = SpreadsheetApp.getUi();
  const sheet = findSheetByMatcher_("WORDS_BASIC");
  const rows = readSheetObjects_(sheet);
  if (rows.length === 0) { ui.alert("⚠️ 單字工作表目前沒有資料"); return; }

  const remoteKeys = fbGetKeysShallow_("GEPT_Core_Basic");
  const lastRow = rows[rows.length - 1];
  const prompt = ui.prompt(
    "⚡ 增量同步核心單字與例句",
    "試算表共 " + rows.length + " 列（最後第 " + lastRow._sheetRow + " 列），雲端現有 " + Object.keys(remoteKeys).length + " 字。\n" +
    "• NEW ＝ 只同步雲端尚未建立的新單字\n" +
    "• 起始列號（如 " + Math.max(2, lastRow._sheetRow - 9) + "）或區間（如 100-120）",
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;

  const targets = filterRowsByRangeExpr_(rows, prompt.getResponseText(), remoteKeys, function (r) {
    return safeKey_(pickField_(r, ["id", "ID", "編號"], ""));
  });
  if (targets.length === 0) { ui.alert("ℹ️ 該範圍沒有需要同步的單字。"); return; }
  const res = syncWordsRows_(targets);
  ui.alert("✅ 增量同步單字完成！更新 " + res.basicCount + " 字（含 " + res.senCount + " 組例句）。");
}

// ============================================================================
// 3. 克漏字閱讀測驗 → reading_quizzes/{quiz_id}
// ============================================================================

function parseReadingQuestions_(r) {
  const rawJson = String(pickField_(r, ["questions", "Questions", "題目JSON"], "")).trim();
  if (rawJson && rawJson.charAt(0) === "[") {
    try {
      const arr = JSON.parse(rawJson);
      if (Array.isArray(arr)) return arr;
    } catch (e) {}
  }

  // 若工作表採扁平化欄位（q1_answer / q1_options / q1_explanation ... q5_* 或 blank_1_*）
  const out = [];
  for (let n = 1; n <= 10; n++) {
    const ans = String(pickField_(r, ["q" + n + "_answer", "answer_" + n, "ans" + n, "題" + n + "答案"], "")).trim();
    if (!ans) continue;
    const rawOpts = String(pickField_(r, ["q" + n + "_options", "options_" + n, "opt" + n, "題" + n + "選項"], "")).trim();
    const opts = rawOpts
      ? rawOpts.split(/[\|,，;；\/]+/).map(function (s) { return s.trim(); }).filter(Boolean)
      : [
          String(r["q" + n + "_opt1"] || r["q" + n + "_A"] || "").trim(),
          String(r["q" + n + "_opt2"] || r["q" + n + "_B"] || "").trim(),
          String(r["q" + n + "_opt3"] || r["q" + n + "_C"] || "").trim(),
          String(r["q" + n + "_opt4"] || r["q" + n + "_D"] || "").trim()
        ].filter(Boolean);
    out.push({
      id: n,
      blank_key: "blank_" + n,
      target_word: String(pickField_(r, ["q" + n + "_target_word", "target_word_" + n], ans)).trim(),
      answer: ans,
      options: opts.length > 0 ? opts : [ans],
      explanation: String(pickField_(r, ["q" + n + "_explanation", "explanation_" + n, "exp" + n, "題" + n + "解析"], "")).trim()
    });
  }
  return out;
}

function buildReadingPayload_(r) {
  const qid = safeKey_(pickField_(r, ["quiz_id", "ID", "id", "篇目ID"], ""));
  if (!qid) return null;
  return {
    id: qid,
    payload: {
      quiz_id: qid,
      Title_E: String(pickField_(r, ["Title_E", "title_e", "英文標題"], "")).trim(),
      Title_C: String(pickField_(r, ["Title_C", "title_c", "中文標題"], "")).trim(),
      category: String(pickField_(r, ["category", "分類", "主題"], "")).trim(),
      difficulty: String(pickField_(r, ["difficulty", "難度", "等級"], "elem1")).trim().toLowerCase(),
      essay: String(pickField_(r, ["essay", "英文文章"], "")).trim(),
      CHTessay: String(pickField_(r, ["CHTessay", "中文翻譯", "文章翻譯"], "")).trim(),
      questions: parseReadingQuestions_(r),
      reserve_1: String(r["reserve_1"] || "").trim(),
      reserve_2: String(r["reserve_2"] || "").trim(),
      reserve_3: String(r["reserve_3"] || "").trim(),
      reserve_4: String(r["reserve_4"] || "").trim()
    }
  };
}

function syncReadingAll() {
  const sheet = findSheetByMatcher_("READING");
  const rows = readSheetObjects_(sheet);
  const mapObj = {};
  rows.forEach(function (r) {
    const built = buildReadingPayload_(r);
    if (built) mapObj[built.id] = built.payload;
  });
  chunkPatch_("reading_quizzes", mapObj, 20);
  bumpMetaVersion_("reading_quizzes");
  SpreadsheetApp.getUi().alert("✅ 已同步 " + Object.keys(mapObj).length + " 篇克漏字閱讀測驗至 reading_quizzes！");
}

function syncReadingIncremental() {
  const ui = SpreadsheetApp.getUi();
  const sheet = findSheetByMatcher_("READING");
  const rows = readSheetObjects_(sheet);
  const remoteKeys = fbGetKeysShallow_("reading_quizzes");
  const lastRow = rows[rows.length - 1];
  if (!lastRow) { ui.alert("⚠️ 閱讀測驗工作表目前沒有資料"); return; }

  const prompt = ui.prompt(
    "⚡ 增量同步克漏字閱讀測驗",
    "試算表共 " + rows.length + " 篇，雲端現有 " + Object.keys(remoteKeys).length + " 篇。\n請輸入 NEW、起始列號（如 " + lastRow._sheetRow + "）或區間：",
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;

  const targets = filterRowsByRangeExpr_(rows, prompt.getResponseText(), remoteKeys, function (r) {
    return safeKey_(pickField_(r, ["quiz_id", "ID", "id"], ""));
  });
  const mapObj = {};
  targets.forEach(function (r) {
    const built = buildReadingPayload_(r);
    if (built) mapObj[built.id] = built.payload;
  });
  if (Object.keys(mapObj).length === 0) { ui.alert("ℹ️ 該範圍沒有需要同步的閱讀篇目。"); return; }
  chunkPatch_("reading_quizzes", mapObj, 20);
  bumpMetaVersion_("reading_quizzes");
  ui.alert("✅ 增量同步閱讀測驗完成！本次更新 " + Object.keys(mapObj).length + " 篇。");
}

// ============================================================================
// 4. 系統公告 → announcements/{id}
// ============================================================================

function syncAnnouncements() {
  const sheet = findSheetByMatcher_("ANNOUNCEMENTS");
  const rows = readSheetObjects_(sheet);
  const mapObj = {};
  const now = Date.now();
  rows.forEach(function (r, idx) {
    const id = safeKey_(pickField_(r, ["id", "ID", "公告編號"], "ANN" + String(idx + 1).padStart(3, "0")));
    const title = String(pickField_(r, ["title", "標題"], "")).trim();
    const content = String(pickField_(r, ["content", "內容"], "")).trim();
    if (!title && !content) return;
    mapObj[id] = {
      id: id,
      title: title,
      content: content,
      date: formatDateYmd_(pickField_(r, ["date", "日期"], "")) || Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"),
      active: parseBool_(pickField_(r, ["active", "啟用", "顯示"], true), true),
      pinned: parseBool_(pickField_(r, ["pinned", "置頂"], false), false),
      order: Number(pickField_(r, ["order", "排序"], idx + 1)) || (idx + 1),
      imageUrl: String(pickField_(r, ["imageUrl", "image", "圖片網址"], "")).trim(),
      imageAlt: String(pickField_(r, ["imageAlt", "圖片說明"], title)).trim(),
      updatedAt: now
    };
  });
  fbRequest_("announcements", "put", mapObj);
  bumpMetaVersion_("announcements");
  SpreadsheetApp.getUi().alert("✅ 已同步 " + Object.keys(mapObj).length + " 則系統公告至 announcements！");
}

// ============================================================================
// 5. 計分與商城規則 → game_config/rules/{key}
// ============================================================================

function syncRules() {
  const sheet = findSheetByMatcher_("RULES");
  const rows = readSheetObjects_(sheet);
  const mapObj = {};
  const now = Date.now();
  rows.forEach(function (r) {
    const key = safeKey_(pickField_(r, ["key", "規則代碼", "代碼"], ""));
    if (!key) return;
    const pts = Number(pickField_(r, ["points", "點數", "數值"], 0));
    mapObj[key] = {
      key: key,
      category: String(pickField_(r, ["category", "分類"], "")).trim(),
      label: String(pickField_(r, ["label", "名稱", "項目"], key)).trim(),
      points: isNaN(pts) ? 0 : pts,
      note: String(pickField_(r, ["note", "備註", "說明"], "")).trim(),
      updatedAt: now
    };
  });
  fbRequest_("game_config/rules", "put", mapObj);
  bumpMetaVersion_("rules");
  SpreadsheetApp.getUi().alert("✅ 已同步 " + Object.keys(mapObj).length + " 條計分與商城規則至 game_config/rules！");
}

// ============================================================================
// 6. 卡牌圖鑑 → cards_meta/{id}
// ============================================================================

function syncCards() {
  const sheet = findSheetByMatcher_("CARDS");
  const rows = readSheetObjects_(sheet);
  const mapObj = {};
  rows.forEach(function (r) {
    const id = safeKey_(pickField_(r, ["id", "ID", "編號", "卡號"], ""));
    if (!id) return;
    mapObj[id] = {
      id: id,
      category: String(pickField_(r, ["category", "分類", "系列"], "精選")).trim(),
      name: String(pickField_(r, ["name", "名稱", "卡名"], id)).trim(),
      rarity: String(pickField_(r, ["rarity", "稀有度"], "N")).trim().toUpperCase(),
      imageUrl: String(pickField_(r, ["imageUrl", "圖片網址", "圖片"], "")).trim(),
      description: String(pickField_(r, ["description", "說明", "介紹"], "")).trim()
    };
  });
  fbRequest_("cards_meta", "put", mapObj);
  bumpMetaVersion_(["cards_meta", "cards"]);
  SpreadsheetApp.getUi().alert("✅ 已同步 " + Object.keys(mapObj).length + " 張卡牌圖鑑至 cards_meta！");
}

// ============================================================================
// 7. 頭像清單 → avatars/{id}
// ============================================================================

function syncAvatars() {
  const sheet = findSheetByMatcher_("AVATARS");
  const rows = readSheetObjects_(sheet);
  const mapObj = {};
  rows.forEach(function (r) {
    const id = safeKey_(pickField_(r, ["id", "ID", "編號"], ""));
    if (!id) return;
    mapObj[id] = {
      id: id,
      AvatarName: String(pickField_(r, ["AvatarName", "name", "名稱"], id)).trim(),
      category: String(pickField_(r, ["category", "分類"], "精選")).trim(),
      imageUrl: String(pickField_(r, ["imageUrl", "圖片網址", "圖片"], "")).trim()
    };
  });
  fbRequest_("avatars", "put", mapObj);
  bumpMetaVersion_("avatars");
  SpreadsheetApp.getUi().alert("✅ 已同步 " + Object.keys(mapObj).length + " 個頭像至 avatars！");
}

// ============================================================================
// 8. Google Drive 自動備份（licenses ＋ users ＋ gept_groups，保留 30 天）
// ============================================================================

function backupFirebaseToDrive_(silent) {
  const folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);

  const snapshot = {
    exportedAt: new Date().toISOString(),
    dbUrl: FIREBASE_DB_URL,
    licenses: readExistingLicensesMap_(),
    users: {},
    gept_groups: {}
  };
  try { snapshot.users = JSON.parse(fbRequest_("users", "get") || "{}") || {}; } catch (e) {}
  try { snapshot.gept_groups = JSON.parse(fbRequest_("gept_groups", "get") || "{}") || {}; } catch (e) {}

  const stamp = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd_HHmmss");
  const fileName = "GEPT_Backup_" + stamp + ".json";
  folder.createFile(fileName, JSON.stringify(snapshot), MimeType.PLAIN_TEXT);

  // 清除超過保留天數的舊備份
  const cutoffMs = Date.now() - BACKUP_KEEP_DAYS * 24 * 60 * 60 * 1000;
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (f.getDateCreated().getTime() < cutoffMs) f.setTrashed(true);
  }

  if (!silent) {
    SpreadsheetApp.getUi().alert("💾 備份完成！\n檔名：" + fileName + "\n位置：Google Drive / " + BACKUP_FOLDER_NAME);
  }
}

function backupFirebaseToDriveManual() { backupFirebaseToDrive_(false); }
function backupFirebaseToDriveDaily() { backupFirebaseToDrive_(true); }

function setupDailyBackupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "backupFirebaseToDriveDaily") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("backupFirebaseToDriveDaily").timeBased().everyDays(1).atHour(3).nearMinute(0).create();
  SpreadsheetApp.getUi().alert("⏰ 已設定每日凌晨 03:00 自動備份雲端學員與共學資料到 Google Drive！");
}

/**
 * gas/sync_gept_licenses.gs
 * 玩轉 GEPT 英檢學院（GEPT Oxford Club）— Google 試算表「授權管制」→ Firebase Realtime Database 同步腳本
 *
 * 對應您目前的 12 欄試算表格式：
 * 序號 | 買家備註 | 允許裝置數 | 狀況 | 積點 | 最後登入日期 | 最新登入日期 | 截止日期 | 連續登入天數 | 小隊邀請碼 | 小組開通 | 小組身分
 *
 * 特色：
 * 1. 逐筆 PATCH 至 licenses/{序號}，絕不洗掉學員線上裝置心跳 (activeSessions)、卡牌收藏 (cards) 與已累積點數 (coins)
 * 2. 完整同步：截止日期 (expireDate)、小隊邀請碼 (defaultInviteCode)、小組開通 (groupEnabled)、小組身分 (groupRole / isGroupAdmin)
 * 3. 若試算表「積點」欄有值且雲端尚無 coins，會自動補上初始積點；已存在的正式帳號點數不會被誤蓋（可改用選單「補點／設定點數」）
 * 4. 支援「從雲端回寫登入日期／積點／連續天數回試算表」與「每日自動到期停用」
 *
 * 使用方式：
 * - 若您原本試算表已有 Apps Script：可新建一個檔案（如 SyncLicenses.gs）貼入本檔，並把下方選單項目加進原本的 onOpen() 即可！
 * - 若有設定 Firebase Rules 寫入權限，建議於 Apps Script「專案設定 → 指令碼屬性」新增 FIREBASE_SECRET（資料庫密鑰）。
 */

const GEPT_FIREBASE_DB_URL = "https://chtreadingcompre-default-rtdb.firebaseio.com";
const GEPT_FIREBASE_SECRET_INLINE = ""; // 建議優先填在「專案設定 → 指令碼屬性 → FIREBASE_SECRET」
const GEPT_LICENSE_SHEET_CANDIDATES = ["授權管制", "GEPT_Account", "Licenses", "licenses", "Account"];

function getGeptFirebaseSecret_() {
  try {
    const fromProp = PropertiesService.getScriptProperties().getProperty("FIREBASE_SECRET");
    if (fromProp && String(fromProp).trim()) return String(fromProp).trim();
  } catch (e) {}
  return String(GEPT_FIREBASE_SECRET_INLINE || "").trim();
}

/**
 * 若您原本已有 onOpen()，請勿重複宣告兩個 onOpen()；
 * 只需把 addGeptLicenseMenu_(ui) 放進您原本的 onOpen() 內即可。
 */
function onOpen() {
  addGeptLicenseMenu_(SpreadsheetApp.getUi());
}

function addGeptLicenseMenu_(ui) {
  ui.createMenu("🔥 GEPT 授權管制同步")
    .addItem("⚡ 增量同步授權序號（只傳新增或指定列）...", "syncGeptLicensesIncremental")
    .addItem("🔄 完整同步全部授權序號（含小組開通／身分／邀請碼／截止日）", "syncGeptLicensesAll")
    .addSeparator()
    .addItem("📥 從雲端回寫「積點／登入日期／連續天數」到試算表", "pullGeptUsageBackToSheet")
    .addItem("🎁 指定單一序號補點／設定積點...", "adjustGeptUserPoints")
    .addSeparator()
    .addItem("⏳ 立即檢查並停用已到期序號", "autoExpireGeptLicensesManual")
    .addItem("⏰ 啟用每日凌晨 00:05 自動到期停用", "setupGeptDailyExpireTrigger")
    .addToUi();
}

function getGeptLicenseSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  for (let i = 0; i < GEPT_LICENSE_SHEET_CANDIDATES.length; i++) {
    const sh = ss.getSheetByName(GEPT_LICENSE_SHEET_CANDIDATES[i]);
    if (sh) return sh;
  }
  throw new Error("找不到授權工作表！請確認工作表名稱為「授權管制」（或在 GEPT_LICENSE_SHEET_CANDIDATES 加入您的工作表名稱）。");
}

function geptFbRequest_(path, method, payload, extraQuery) {
  const cleanPath = String(path || "").replace(/^\/+/, "");
  const secret = getGeptFirebaseSecret_();
  const qParts = [];
  if (extraQuery) qParts.push(String(extraQuery).replace(/^[?&]+/, ""));
  if (secret) qParts.push("auth=" + encodeURIComponent(secret));
  const queryStr = qParts.length > 0 ? "?" + qParts.join("&") : "";
  const url = GEPT_FIREBASE_DB_URL + "/" + cleanPath + ".json" + queryStr;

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
    throw new Error("Firebase " + String(method || "get").toUpperCase() + " /" + cleanPath + " 失敗 (" + code + "): " + res.getContentText());
  }
  return res.getContentText();
}

function geptSafeKey_(raw) {
  return String(raw || "").trim().toUpperCase().replace(/[.#$\[\]\/]/g, "_");
}

function formatGeptDate_(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  if (Object.prototype.toString.call(raw) === "[object Date]" && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, "Asia/Taipei", "yyyy-MM-dd");
  }
  const s = String(raw).trim();
  if (!s) return "";
  const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (!m) return "";
  const y = m[1];
  const mo = String(Number(m[2])).padStart(2, "0");
  const d = String(Number(m[3])).padStart(2, "0");
  return y + "-" + mo + "-" + d;
}

function parseGeptGroupEnabled_(raw) {
  const s = String(raw === null || raw === undefined ? "" : raw).trim().toLowerCase();
  return s === "啟用" || s === "是" || s === "開通" || s === "true" || s === "y" || s === "yes" || s === "1";
}

function parseGeptGroupRole_(raw) {
  const s = String(raw === null || raw === undefined ? "" : raw).trim().toLowerCase();
  if (s === "管理者" || s === "管理員" || s === "管理人" || s === "admin") return "admin";
  if (s === "老師" || s === "組長" || s === "導師" || s === "teacher") return "teacher";
  return "student";
}

function readGeptLicenseRows_() {
  const sheet = getGeptLicenseSheet_();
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
    if (String(obj["序號"] || "").trim()) rows.push(obj);
  }
  return rows;
}

function buildGeptLicensePayload_(r, existingRemote) {
  const id = geptSafeKey_(r["序號"]);
  if (!id) return null;

  const groupEnabled = parseGeptGroupEnabled_(r["小組開通"]);
  const groupRole = parseGeptGroupRole_(r["小組身分"]);
  const rawInvite = r["小隊邀請碼"] !== undefined ? r["小隊邀請碼"] : r["小組邀請碼"];
  const defaultInviteCode = String(rawInvite || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const buyerNote = String(r["買家備註"] || "").trim();

  const payload = {
    buyerNote: buyerNote,
    maxdevice: Number(r["允許裝置數"] || 2) || 2,
    status: String(r["狀況"] || "未啟用").trim(),
    expireDate: formatGeptDate_(r["截止日期"]),
    defaultInviteCode: defaultInviteCode,
    groupEnabled: groupEnabled,
    groupRole: groupRole,
    isGroupAdmin: Boolean(groupEnabled && (groupRole === "admin" || groupRole === "teacher"))
  };

  // 若雲端還沒有名字，幫忙帶入買家備註當預設顯示名稱（不覆蓋學員自己改過的名字）
  if (buyerNote && (!existingRemote || !existingRemote.name)) {
    payload.name = buyerNote;
  }

  // 積點保護：記錄 initialPoints；只有當雲端尚無 coins 時才寫入 coins，避免把學員辛苦賺的點數洗回試算表舊數字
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

/**
 * 完整同步「授權管制」全部列至 Firebase licenses/{序號}（逐筆 PATCH，保護線上裝置與學習紀錄）
 */
function syncGeptLicensesAll() {
  const rows = readGeptLicenseRows_();
  if (rows.length === 0) {
    SpreadsheetApp.getUi().alert("⚠️ 授權工作表目前沒有有效序號資料。");
    return;
  }

  let existingAll = {};
  try {
    const raw = geptFbRequest_("licenses", "get");
    existingAll = JSON.parse(raw || "{}") || {};
  } catch (e) {}

  let count = 0;
  rows.forEach(function (r) {
    const id = geptSafeKey_(r["序號"]);
    const built = buildGeptLicensePayload_(r, existingAll[id] || null);
    if (!built) return;
    geptFbRequest_("licenses/" + built.id, "patch", built.payload);
    count++;
  });

  SpreadsheetApp.getUi().alert(
    "✅ 已安全同步 " + count + " 筆 GEPT 授權序號至 Firebase！\n\n" +
    "已包含：允許裝置數、狀況、截止日期、小隊邀請碼、小組開通、小組身分（管理者／老師／學生），並保留線上裝置與學員卡牌點數。"
  );
}

/**
 * 增量同步授權序號（可輸入 NEW、起始列號如 2、或區間如 2-10）
 */
function syncGeptLicensesIncremental() {
  const ui = SpreadsheetApp.getUi();
  const rows = readGeptLicenseRows_();
  if (rows.length === 0) {
    ui.alert("⚠️ 授權工作表目前沒有有效序號資料。");
    return;
  }

  let existingAll = {};
  try {
    const raw = geptFbRequest_("licenses", "get");
    existingAll = JSON.parse(raw || "{}") || {};
  } catch (e) {}

  const missingRows = rows.filter(function (r) { return !existingAll[geptSafeKey_(r["序號"])]; });
  const lastRow = rows[rows.length - 1];
  const prompt = ui.prompt(
    "⚡ 增量同步 GEPT 授權序號",
    "目前共 " + rows.length + " 筆序號（雲端尚未建立：" + missingRows.length + " 筆）。\n" +
    "請輸入同步範圍：\n" +
    "• NEW ＝ 只同步雲端尚未建立的新序號\n" +
    "• 2-" + lastRow._sheetRow + " ＝ 同步指定列區間\n" +
    "• 單一列號（如 " + lastRow._sheetRow + "）＝ 從該列同步到最後一列",
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;

  const expr = String(prompt.getResponseText() || "").trim().toUpperCase();
  let targets = [];
  if (!expr || expr === "NEW") {
    targets = missingRows;
  } else if (/^\d+\s*[-~～]\s*\d+$/.test(expr)) {
    const m = expr.match(/^(\d+)\s*[-~～]\s*(\d+)$/);
    const s = Math.min(Number(m[1]), Number(m[2]));
    const e = Math.max(Number(m[1]), Number(m[2]));
    targets = rows.filter(function (r) { return r._sheetRow >= s && r._sheetRow <= e; });
  } else if (/^\d+$/.test(expr)) {
    const s = Number(expr);
    targets = rows.filter(function (r) { return r._sheetRow >= s; });
  } else {
    ui.alert("⚠️ 格式錯誤，請輸入 NEW、起始列號（如 3）或區間（如 2-5）。");
    return;
  }

  let count = 0;
  targets.forEach(function (r) {
    const id = geptSafeKey_(r["序號"]);
    const built = buildGeptLicensePayload_(r, existingAll[id] || null);
    if (!built) return;
    geptFbRequest_("licenses/" + built.id, "patch", built.payload);
    count++;
  });

  ui.alert("✅ 增量同步完成！本次更新 " + count + " 筆授權序號。");
}

/**
 * 從雲端回寫「積點／最後登入日期／最新登入日期／連續登入天數」回 Google 試算表
 */
function pullGeptUsageBackToSheet() {
  const sheet = getGeptLicenseSheet_();
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return;

  const headers = values[0].map(function (h) { return String(h || "").trim(); });
  const idCol = headers.indexOf("序號");
  const ptsCol = headers.indexOf("積點");
  const lastCol = headers.indexOf("最後登入日期");
  const latestCol = headers.indexOf("最新登入日期");
  const streakCol = headers.indexOf("連續登入天數");
  if (idCol < 0) throw new Error("工作表缺少「序號」欄");

  const licenses = JSON.parse(geptFbRequest_("licenses", "get") || "{}") || {};
  const users = JSON.parse(geptFbRequest_("users", "get") || "{}") || {};

  let updated = 0;
  for (let i = 1; i < values.length; i++) {
    const id = geptSafeKey_(values[i][idCol]);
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
 * 指定單一序號補點或設定點數（同時更新 licenses/{id}/coins 與 users/{id}/profile/points）
 */
function adjustGeptUserPoints() {
  const ui = SpreadsheetApp.getUi();
  const p1 = ui.prompt("🎁 指定序號補點／設定積點（步驟 1/2）", "請輸入授權序號（例如 CHTUNG2016 或 BRYSON2016）：", ui.ButtonSet.OK_CANCEL);
  if (p1.getSelectedButton() !== ui.Button.OK) return;
  const id = geptSafeKey_(p1.getResponseText());
  if (!id) return;

  const lic = JSON.parse(geptFbRequest_("licenses/" + id, "get") || "null") || {};
  const usr = JSON.parse(geptFbRequest_("users/" + id + "/profile", "get") || "null") || {};
  const curPts = Number(usr.points !== undefined ? usr.points : (lic.coins || 0));

  const p2 = ui.prompt(
    "🎁 調整 " + id + " 的積點（步驟 2/2）",
    "目前雲端積點：" + curPts + " pts\n請輸入調整方式：\n• 輸入 +500 或 -100 ＝ 加減點數\n• 輸入 9999 ＝ 直接設定為 9999 點",
    ui.ButtonSet.OK_CANCEL
  );
  if (p2.getSelectedButton() !== ui.Button.OK) return;
  const expr = String(p2.getResponseText() || "").trim();
  let nextPts = curPts;
  if (/^[+-]\d+$/.test(expr)) nextPts = Math.max(0, curPts + Number(expr));
  else if (/^\d+$/.test(expr)) nextPts = Number(expr);
  else { ui.alert("⚠️ 格式錯誤"); return; }

  geptFbRequest_("licenses/" + id, "patch", { coins: nextPts });
  geptFbRequest_("users/" + id + "/profile", "patch", { points: nextPts, updatedAt: Date.now() });
  ui.alert("✅ 已將 " + id + " 的積點更新為 " + nextPts + " pts！");
}

/**
 * 自動檢查並停用已到期序號（截止日期 < 今天台灣日期）
 */
function autoExpireGeptLicenses_(silent) {
  const sheet = getGeptLicenseSheet_();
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
    const id = geptSafeKey_(values[i][idCol]);
    if (!id || id === "50TEST") continue;
    if (String(values[i][statusCol] || "").trim() !== "啟用") continue;
    const expStr = formatGeptDate_(values[i][expireCol]);
    if (!expStr) continue;
    if (todayStr > expStr) {
      sheet.getRange(i + 1, statusCol + 1).setValue("已到期");
      geptFbRequest_("licenses/" + id, "patch", { status: "已到期", expireDate: expStr });
      expiredIds.push(id + "（" + expStr + "）");
    }
  }

  if (!silent) {
    SpreadsheetApp.getUi().alert(
      expiredIds.length > 0
        ? "⏳ 已停用 " + expiredIds.length + " 筆到期序號：\n" + expiredIds.join("\n")
        : "✅ 目前沒有已到期的啟用中序號（今日 " + todayStr + "）。"
    );
  }
}

function autoExpireGeptLicensesManual() { autoExpireGeptLicenses_(false); }
function autoExpireGeptLicensesDaily() { autoExpireGeptLicenses_(true); }

function setupGeptDailyExpireTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "autoExpireGeptLicensesDaily") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("autoExpireGeptLicensesDaily").timeBased().everyDays(1).atHour(0).nearMinute(5).create();
  SpreadsheetApp.getUi().alert("⏰ 已設定每日台灣時間凌晨 00:05 自動檢查並停用到期序號！");
}

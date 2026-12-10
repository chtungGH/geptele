// assets/js/englishSpeech.js?v=20261210d
// GEPT Oxford Club — 自然英文語音發音引擎（支援多段數值語速 0.7x~1.3x、預設開關、美/英口音切換與播畢 onEnd 回呼）

const ACCENT_STORAGE_KEY = "gept_speech_accent";
const RATE_NUM_STORAGE_KEY = "gept_speech_rate_num";
const AUTO_SPEAK_DEFAULT_KEY = "gept_speech_auto_default";

export const SPEECH_ACCENTS = [
  { key: "en-US", label: "美式發音 (US)", shortLabel: "美式 US" },
  { key: "en-GB", label: "英式發音 (UK)", shortLabel: "英式 UK" }
];

export const SPEECH_RATE_OPTIONS = [
  { value: 0.7, label: "0.7x（慢速）", shortLabel: "0.7x" },
  { value: 0.8, label: "0.8x", shortLabel: "0.8x" },
  { value: 0.9, label: "0.9x", shortLabel: "0.9x" },
  { value: 1.0, label: "1.0x（標準）", shortLabel: "1.0x" },
  { value: 1.1, label: "1.1x（預設推薦）", shortLabel: "1.1x" },
  { value: 1.2, label: "1.2x（流暢）", shortLabel: "1.2x" },
  { value: 1.3, label: "1.3x（進階快讀）", shortLabel: "1.3x" }
];

export const DEFAULT_SPEECH_RATE = 1.1;
export const SLOW_SPEECH_RATE = 0.7;

let cachedAccent = "en-US";
let cachedRate = DEFAULT_SPEECH_RATE;
let cachedAutoSpeakDefault = true;
let voicesLoaded = false;
let globalSpeechBound = false;
let activeSpeechToken = 0;
let activeUtteranceRef = null;
const speechListeners = new Set();

function clampRate(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_SPEECH_RATE;
  const rounded = Math.round(n * 10) / 10;
  return Math.min(1.3, Math.max(0.7, rounded));
}

try {
  const savedAcc = localStorage.getItem(ACCENT_STORAGE_KEY);
  if (savedAcc === "en-US" || savedAcc === "en-GB") cachedAccent = savedAcc;

  const savedRateNum = localStorage.getItem(RATE_NUM_STORAGE_KEY);
  if (savedRateNum !== null && savedRateNum !== "") {
    cachedRate = clampRate(savedRateNum);
  }

  const savedAuto = localStorage.getItem(AUTO_SPEAK_DEFAULT_KEY);
  if (savedAuto === "0") cachedAutoSpeakDefault = false;
  else if (savedAuto === "1") cachedAutoSpeakDefault = true;
} catch {}

function notifySpeechChange() {
  const state = {
    accent: cachedAccent,
    rate: cachedRate,
    autoSpeakDefault: cachedAutoSpeakDefault
  };
  speechListeners.forEach((cb) => {
    try { cb(state); } catch {}
  });
}

export function onSpeechSettingsChange(cb) {
  if (typeof cb === "function") speechListeners.add(cb);
  return () => speechListeners.delete(cb);
}

export function getSpeechAccent() {
  return cachedAccent;
}

export function setSpeechAccent(accent) {
  cachedAccent = accent === "en-GB" ? "en-GB" : "en-US";
  try { localStorage.setItem(ACCENT_STORAGE_KEY, cachedAccent); } catch {}
  notifySpeechChange();
  return cachedAccent;
}

export function getSpeechRate() {
  return cachedRate;
}

export function setSpeechRate(nextRate) {
  cachedRate = clampRate(nextRate);
  try { localStorage.setItem(RATE_NUM_STORAGE_KEY, String(cachedRate)); } catch {}
  notifySpeechChange();
  return cachedRate;
}

export function formatRateLabel(rate = cachedRate) {
  const r = clampRate(rate);
  return `${r.toFixed(1)}x`;
}

export function getAutoSpeakDefault() {
  return cachedAutoSpeakDefault;
}

export function setAutoSpeakDefault(enabled) {
  cachedAutoSpeakDefault = Boolean(enabled);
  try { localStorage.setItem(AUTO_SPEAK_DEFAULT_KEY, cachedAutoSpeakDefault ? "1" : "0"); } catch {}
  notifySpeechChange();
  return cachedAutoSpeakDefault;
}

// 向下相容舊函式名
export function getSpeechRateKey() {
  return cachedRate <= 0.8 ? "slow" : "normal";
}
export function setSpeechRateKey(rateKey) {
  return setSpeechRate(rateKey === "slow" ? SLOW_SPEECH_RATE : DEFAULT_SPEECH_RATE);
}
export function getSpeechRateValue(rateOpt = cachedRate) {
  if (typeof rateOpt === "number" && Number.isFinite(rateOpt)) return clampRate(rateOpt);
  if (rateOpt === "slow") return SLOW_SPEECH_RATE;
  if (rateOpt === "normal") return cachedRate;
  const parsed = Number(rateOpt);
  if (Number.isFinite(parsed) && parsed > 0) return clampRate(parsed);
  return cachedRate;
}

function scoreEnglishVoice(voice, targetLang) {
  if (!voice || !voice.lang) return -1;
  const lang = String(voice.lang).toLowerCase().replace("_", "-");
  const name = String(voice.name || "").toLowerCase();
  const target = String(targetLang || "en-US").toLowerCase();
  if (!lang.startsWith("en")) return -1;

  let score = 0;
  if (lang === target) score += 100;
  else if (lang.startsWith(target.slice(0, 5))) score += 80;
  else score += 20;

  if (name.includes("natural")) score += 45;
  if (name.includes("aria") || name.includes("jenny") || name.includes("guy") || name.includes("sonia") || name.includes("libby")) score += 40;
  if (name.includes("google us english") && target === "en-us") score += 42;
  if (name.includes("google uk english") && target === "en-gb") score += 42;
  if (name.includes("samantha") || name.includes("alex") || name.includes("daniel") || name.includes("karen")) score += 35;
  if (name.includes("microsoft") && !name.includes("david") && !name.includes("zira")) score += 25;
  if (name.includes("enhanced") || name.includes("premium")) score += 30;
  if (voice.localService) score += 5;

  return score;
}

function pickBestEnglishVoice(targetLang = cachedAccent) {
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof synth.getVoices !== "function") return null;
    const voices = synth.getVoices() || [];
    if (voices.length === 0) return null;
    voicesLoaded = true;

    let best = null;
    let bestScore = -1;
    for (const v of voices) {
      const s = scoreEnglishVoice(v, targetLang);
      if (s > bestScore) {
        bestScore = s;
        best = v;
      }
    }
    return best;
  } catch {
    return null;
  }
}

export function cleanEnglishForSpeech(rawText = "") {
  return String(rawText || "")
    .replace(/_{2,}/g, " blank ")
    .replace(/\(\s*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stopEnglishSpeech() {
  activeSpeechToken++;
  activeUtteranceRef = null;
  try { window.speechSynthesis?.cancel(); } catch {}
}

/**
 * 朗讀英文單字或例句
 * 支援 opts.onEnd(reason)：當整段語音朗讀完畢、錯誤或安全逾時時保證最多觸發一次；
 * 若中途呼叫 stopEnglishSpeech() 或啟動新朗讀，舊的 onEnd 會自動作廢不誤觸。
 */
export function speakEnglish(rawText, opts = {}) {
  const onEnd = typeof opts.onEnd === "function" ? opts.onEnd : null;

  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    if (opts.userInitiated) window.showToast?.("此瀏覽器暫不支援語音朗讀功能", "warn");
    return false;
  }

  if (window.SoundFX?.isMuted?.()) {
    if (opts.userInitiated) window.SoundFX?.notifyMutedSpeechAttempt?.();
    return false;
  }

  const text = cleanEnglishForSpeech(rawText);
  if (!text) return false;

  const accent = opts.accent || cachedAccent || "en-US";
  const rate = getSpeechRateValue(opts.rate !== undefined ? opts.rate : cachedRate);
  const myToken = ++activeSpeechToken;

  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const utter = new SpeechSynthesisUtterance(text);
    activeUtteranceRef = utter; // 避免瀏覽器 GC 提前回收導致 onend 不觸發
    utter.lang = accent;
    utter.rate = rate;
    utter.pitch = 1.0;

    const bestVoice = pickBestEnglishVoice(accent);
    if (bestVoice) {
      utter.voice = bestVoice;
      utter.lang = bestVoice.lang || accent;
    }

    const triggerEl = opts.triggerEl || null;
    if (triggerEl) triggerEl.classList.add("is-speaking");

    let settled = false;
    let fallbackTimer = null;

    const finish = (reason = "end") => {
      if (settled) return;
      settled = true;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (triggerEl) triggerEl.classList.remove("is-speaking");
      if (activeUtteranceRef === utter) activeUtteranceRef = null;
      if (myToken === activeSpeechToken && onEnd) {
        try { onEnd(reason); } catch {}
      }
    };

    utter.onend = () => finish("end");
    utter.onerror = () => finish("error");

    const estMs = Math.min(18000, Math.max(2600, Math.round((text.length * 115) / Math.max(0.65, rate)) + 1200));
    fallbackTimer = setTimeout(() => finish("timeout"), estMs);

    synth.speak(utter);
    return true;
  } catch (err) {
    console.warn("[EnglishSpeech] 朗讀失敗:", err);
    return false;
  }
}

function escapeAttr(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * 產生統一英文發音喇叭按鈕（可指定明確數值語速 rate，或 slow: true 強制 0.7x）
 */
export function renderSpeakBtnHtml(text, {
  label = "",
  size = "sm",
  slow = false,
  rate = null,
  title = "點擊聽英文發音",
  extraClass = ""
} = {}) {
  const clean = String(text || "").trim();
  if (!clean) return "";
  const sizeCls = size === "lg"
    ? "px-3.5 py-2 text-sm gap-2"
    : size === "xs"
      ? "px-2 py-1 text-[11px] gap-1"
      : "px-2.5 py-1.5 text-xs gap-1.5";

  const resolvedRate = slow ? SLOW_SPEECH_RATE : (rate !== null && rate !== undefined ? clampRate(rate) : null);
  const rateAttr = resolvedRate !== null ? `data-speak-rate="${resolvedRate}"` : "";
  const iconCls = slow ? "fa-solid fa-ear-listen" : "fa-solid fa-volume-high";

  return `
    <button
      type="button"
      class="speak-btn inline-flex items-center justify-center rounded-full font-bold transition cursor-pointer select-none border border-[#CFD9E7] bg-white hover:bg-paperDark hover:border-indigoInk/60 text-indigoInk shadow-sm ${sizeCls} ${extraClass}"
      data-speak-en="${escapeAttr(clean)}"
      ${rateAttr}
      title="${escapeAttr(title)}"
      aria-label="${escapeAttr(title)}"
    >
      <i class="${iconCls}"></i>
      ${label ? `<span>${escapeAttr(label)}</span>` : ""}
    </button>
  `;
}

/**
 * 產生子測驗專用「本輪語速選擇器 HTML」（顯示 0.7x ~ 1.3x）
 */
export function renderRateSelectHtml(id, activeRate = cachedRate, extraClass = "") {
  const cur = clampRate(activeRate);
  return `
    <select id="${escapeAttr(id)}" class="bg-paper border border-[#CFD9E7] rounded-xl px-2.5 py-1.5 text-xs font-black text-indigoInk cursor-pointer focus:outline-none focus:border-indigoInk ${extraClass}" title="調整本輪英文朗讀語速">
      ${SPEECH_RATE_OPTIONS.map((opt) => `<option value="${opt.value}" ${Math.abs(opt.value - cur) < 0.05 ? "selected" : ""}>語速 ${opt.shortLabel}</option>`).join("")}
    </select>
  `;
}

export function initGlobalEnglishSpeech() {
  if (globalSpeechBound || typeof window === "undefined") return;
  globalSpeechBound = true;

  try {
    const synth = window.speechSynthesis;
    if (synth) {
      synth.getVoices();
      if ("onvoiceschanged" in synth) {
        synth.onvoiceschanged = () => { voicesLoaded = true; };
      }
    }
  } catch {}

  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-speak-en]");
    if (!btn) return;
    e.stopPropagation();
    const text = btn.getAttribute("data-speak-en") || "";
    const rateAttr = btn.getAttribute("data-speak-rate");
    const accentAttr = btn.getAttribute("data-speak-accent") || undefined;
    const rate = rateAttr !== null && rateAttr !== "" ? rateAttr : cachedRate;
    speakEnglish(text, {
      rate,
      accent: accentAttr,
      userInitiated: true,
      triggerEl: btn
    });
  });

  window.EnglishSpeech = {
    speak: speakEnglish,
    stop: stopEnglishSpeech,
    getAccent: getSpeechAccent,
    setAccent: setSpeechAccent,
    getRate: getSpeechRate,
    setRate: setSpeechRate,
    formatRateLabel,
    getAutoSpeakDefault,
    setAutoSpeakDefault,
    getRateKey: getSpeechRateKey,
    setRateKey: setSpeechRateKey,
    onSettingsChange: onSpeechSettingsChange,
    isVoicesLoaded: () => voicesLoaded
  };
}

// modules/profile/themePicker.js
// 個人偏好與預設發音設定：預設英文語速 (0.7x~1.3x) ＋ 預設自動發音開關 ＋ 口音 ＋ 音效風格 ＋ 主題 ＋ 字體大小

import { THEMES, applyTheme, normalizeThemeId } from "../../assets/js/themes.js?v=20261212a";
import { SOUND_STYLES, SoundFX } from "../../assets/js/soundFX.js?v=20261212a";
import {
  SPEECH_ACCENTS,
  SPEECH_RATE_OPTIONS,
  getSpeechAccent,
  setSpeechAccent,
  getSpeechRate,
  setSpeechRate,
  formatRateLabel,
  getAutoSpeakDefault,
  setAutoSpeakDefault,
  speakEnglish
} from "../../assets/js/firebaseConfig.js?v=20261212a";

export function renderThemePickerSection(container, state) {
  if (!container) return;

  const activeTheme = normalizeThemeId(window.UserStore?.getTheme?.() || state?.userData?.theme || "academy");
  const activeAccent = getSpeechAccent();
  const activeRate = getSpeechRate();
  const activeAutoSpeak = getAutoSpeakDefault();
  const activeSound = SoundFX.getStyle();
  const activeFont = window.UserStore?.getFontScale?.() || document.documentElement.dataset.fontScale || "standard";

  container.innerHTML = `
    <div class="space-y-5">
      <!-- 1. 預設英文語速（0.7x ~ 1.3x） -->
      <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="text-xs sm:text-sm font-black text-indigoInk"><i class="fa-solid fa-gauge-high text-gilded mr-1.5"></i>預設英文朗讀語速（目前：${formatRateLabel(activeRate)}）</span>
            <p class="text-[11px] text-mutedText mt-0.5">測驗開始時會自動套用此預設語速，作答中仍可單獨微調；「慢速」鈕固定為 0.7x</p>
          </div>
          <button type="button" id="tp-test-speech-btn" class="px-3 py-1.5 rounded-xl bg-white hover:bg-paperDark border border-[#CFD9E7] text-xs font-black text-indigoInk cursor-pointer shrink-0">
            <i class="fa-solid fa-volume-high mr-1"></i>試聽目前語速 (${formatRateLabel(activeRate)})
          </button>
        </div>
        <div class="flex flex-wrap gap-2">
          ${SPEECH_RATE_OPTIONS.map((opt) => {
            const isAct = Math.abs(opt.value - activeRate) < 0.05;
            return `
              <button type="button" data-rate-val="${opt.value}" class="tp-rate-btn px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
                isAct
                  ? "bg-indigoInk text-white border-indigoInk shadow-sm"
                  : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
              }">${opt.label}</button>
            `;
          }).join("")}
        </div>
      </div>

      <!-- 2. 測驗預設發音開關 ＋ 英文口音 -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
          <span class="block text-xs font-black text-indigoInk"><i class="fa-solid fa-headphones text-indigoLight mr-1.5"></i>測驗預設是否自動發音</span>
          <div class="grid grid-cols-2 gap-2">
            <button type="button" data-autospeak="1" class="tp-autospeak-btn py-2 px-3 rounded-xl text-xs font-black border transition cursor-pointer ${
              activeAutoSpeak ? "bg-jade text-white border-jade shadow-sm" : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
            }">預設開啟發音</button>
            <button type="button" data-autospeak="0" class="tp-autospeak-btn py-2 px-3 rounded-xl text-xs font-black border transition cursor-pointer ${
              !activeAutoSpeak ? "bg-indigoInk text-white border-indigoInk shadow-sm" : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
            }">預設關閉（手動點）</button>
          </div>
        </div>

        <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
          <span class="block text-xs font-black text-indigoInk"><i class="fa-solid fa-earth-americas text-jade mr-1.5"></i>英文朗讀口音</span>
          <div class="grid grid-cols-2 gap-2">
            ${SPEECH_ACCENTS.map((a) => `
              <button type="button" data-accent="${a.key}" class="tp-accent-btn py-2 px-3 rounded-xl text-xs font-black border transition cursor-pointer ${
                activeAccent === a.key ? "bg-indigoInk text-white border-indigoInk shadow-sm" : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
              }">${a.label}</button>
            `).join("")}
          </div>
        </div>
      </div>

      <!-- 3. 互動音效風格 ＋ 全站字體大小 -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
          <span class="block text-xs font-black text-indigoInk"><i class="fa-solid fa-music text-cinnabar mr-1.5"></i>互動音效風格</span>
          <div class="grid grid-cols-2 gap-2">
            ${SOUND_STYLES.map((s) => `
              <button type="button" data-sound-style="${s.key}" class="tp-sound-btn p-2.5 rounded-xl text-left border-2 transition cursor-pointer ${
                activeSound === s.key ? "bg-amber-50 border-cinnabar text-indigoInk shadow-sm" : "bg-white hover:bg-paperDark border-[#D8E0EB] text-inkText"
              }">
                <div class="text-xs font-black">${s.label}</div>
                <div class="text-[10px] text-mutedText mt-0.5">${s.shortLabel}</div>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="p-4 rounded-2xl bg-paper border border-[#D8E0EB] space-y-2.5">
          <span class="block text-xs font-black text-indigoInk"><i class="fa-solid fa-text-height text-cinnabar mr-1.5"></i>全站字體大小</span>
          <div class="grid grid-cols-2 gap-2">
            <button type="button" data-font="standard" class="tp-font-btn py-2.5 px-3 rounded-xl text-xs font-black border transition cursor-pointer ${
              activeFont !== "large" ? "bg-indigoInk text-white border-indigoInk shadow-sm" : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
            }">標準字</button>
            <button type="button" data-font="large" class="tp-font-btn py-2.5 px-3 rounded-xl text-xs font-black border transition cursor-pointer ${
              activeFont === "large" ? "bg-cinnabar text-white border-cinnabar shadow-sm" : "bg-white hover:bg-paperDark text-indigoInk border-[#CFD9E7]"
            }">大字護眼</button>
          </div>
        </div>
      </div>

      <!-- 4. 介面風格主題 -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${Object.values(THEMES).map((t) => {
          const isActive = t.id === activeTheme;
          return `
            <button type="button" data-theme-id="${t.id}" class="tp-theme-btn p-4 rounded-2xl text-left border-2 transition cursor-pointer ${
              isActive ? "bg-indigo-50/60 border-indigoInk shadow-sm" : "bg-paper hover:bg-paperDark border-[#D8E0EB]"
            }">
              <div class="flex items-center justify-between gap-2">
                <span class="font-serif font-black text-sm text-indigoInk">${t.name}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${isActive ? "bg-indigoInk text-white" : "bg-white text-mutedText border border-[#CFD9E7]"}">
                  ${isActive ? "使用中" : t.badge}
                </span>
              </div>
              <p class="text-[11px] text-mutedText mt-1">${t.description}</p>
              <div class="flex items-center gap-1.5 mt-2.5">
                <span class="w-5 h-5 rounded-full border border-slate-300" style="background:${t.preview.bg}"></span>
                <span class="w-5 h-5 rounded-full border border-slate-300" style="background:${t.preview.card}"></span>
                <span class="w-5 h-5 rounded-full border border-slate-300" style="background:${t.preview.accent}"></span>
                <span class="w-5 h-5 rounded-full border border-slate-300" style="background:${t.preview.text}"></span>
              </div>
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

export function bindThemePickerSection(container, state, ctx) {
  if (!container) return;
  const rerender = () => {
    renderThemePickerSection(container, state);
    bindThemePickerSection(container, state, ctx);
    window.forceSyncHeaderFromStore?.();
  };

  container.querySelectorAll(".tp-rate-btn").forEach((btn) => {
    btn.onclick = () => {
      const next = setSpeechRate(Number(btn.getAttribute("data-rate-val")));
      window.SoundFX?.playTap?.();
      speakEnglish("Practice makes perfect.", { rate: next, userInitiated: true });
      rerender();
    };
  });

  container.querySelectorAll(".tp-autospeak-btn").forEach((btn) => {
    btn.onclick = () => {
      const enabled = btn.getAttribute("data-autospeak") === "1";
      setAutoSpeakDefault(enabled);
      window.SoundFX?.playTap?.();
      window.showToast?.(enabled ? "已設定測驗預設開啟發音" : "已設定測驗預設關閉自動發音", "info");
      rerender();
    };
  });

  container.querySelectorAll(".tp-accent-btn").forEach((btn) => {
    btn.onclick = () => {
      const next = setSpeechAccent(btn.getAttribute("data-accent"));
      window.SoundFX?.playTap?.();
      speakEnglish("Welcome to GEPT Oxford Club!", { accent: next, userInitiated: true });
      rerender();
    };
  });

  const testBtn = container.querySelector("#tp-test-speech-btn");
  if (testBtn) {
    testBtn.onclick = () => {
      speakEnglish("Good job! Keep practicing every day.", { rate: getSpeechRate(), triggerEl: testBtn, userInitiated: true });
    };
  }

  container.querySelectorAll(".tp-sound-btn").forEach((btn) => {
    btn.onclick = () => {
      SoundFX.setStyle(btn.getAttribute("data-sound-style"));
      SoundFX.playCorrect();
      rerender();
    };
  });

  container.querySelectorAll(".tp-font-btn").forEach((btn) => {
    btn.onclick = async () => {
      const next = btn.getAttribute("data-font") === "large" ? "large" : "standard";
      if (window.UserStore?.setFontScale) await window.UserStore.setFontScale(next);
      else document.documentElement.dataset.fontScale = next;
      SoundFX.playTap();
      rerender();
    };
  });

  container.querySelectorAll(".tp-theme-btn").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.getAttribute("data-theme-id");
      applyTheme(id);
      if (window.UserStore?.setTheme) await window.UserStore.setTheme(id);
      SoundFX.playTap();
      rerender();
    };
  });
}

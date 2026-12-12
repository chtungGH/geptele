// assets/js/router.js?v=20261210d
// 玩轉 GEPT 英檢學院 SPA 路由器：6 大主導覽分頁（首頁／測驗／單字遊戲／卡牌圖鑑／共學小組／個人資料）＋ 語音／詳解／音效自動初始化

import { applyTheme, initThemeObserver } from "./themes.js?v=20261212a";
import { ensureAccessReady, syncAuthHeaderButton } from "./accessGate.js?v=20261212a";
import { initTopBarMuteButton } from "./soundFX.js?v=20261212a";
import { initGlobalEnglishSpeech, stopEnglishSpeech } from "./firebaseConfig.js?v=20261212a";
import { initGlobalWordDetailModal } from "./wordDetailModal.js?v=20261212a";

export const MODULES = [
  // 6 大主導覽分頁（依使用者指定順序：首頁 → 測驗大廳 → 單字遊戲 → 卡牌圖鑑 → 共學小組 → 個人資料）
  { id: "home", name: "首頁及公告", shortName: "首頁", icon: "fa-house-chimney", path: "../../modules/home/script.js", showInNav: true },
  { id: "lobby", name: "測驗大廳", shortName: "測驗", icon: "fa-graduation-cap", path: "../../modules/lobby/script.js", showInNav: true },
  { id: "games", name: "單字遊戲", shortName: "遊戲", icon: "fa-gamepad", path: "../../modules/games/script.js", showInNav: true },
  { id: "card", name: "卡牌圖鑑", shortName: "卡牌", icon: "fa-wand-magic-sparkles", path: "../../modules/card/script.js", showInNav: true },
  { id: "groups", name: "共學小組", shortName: "小組", icon: "fa-people-group", path: "../../modules/groups/script.js", showInNav: true },
  { id: "profile", name: "個人資料", shortName: "個人", icon: "fa-user-graduate", path: "../../modules/profile/main.js", showInNav: true },

  // 隱藏模組（日後開放商城時改為 showInNav: true 即可）
  { id: "shop", name: "商城", shortName: "商城", icon: "fa-store", path: "../../modules/shop/script.js", showInNav: false },

  // 測驗子單元（高亮父分頁 lobby）
  { id: "vocabulary", name: "核心單字選擇", parent: "lobby", path: "../../modules/vocabulary/script.js", showInNav: false },
  { id: "sentences", name: "生活情境句子", parent: "lobby", path: "../../modules/sentences/script.js", showInNav: false },
  { id: "cloze", name: "智慧克漏字拼寫", parent: "lobby", path: "../../modules/cloze/script.js", showInNav: false },
  { id: "reading", name: "克漏字閱讀測驗", parent: "lobby", path: "../../modules/reading/script.js", showInNav: false }
];

let currentModule = null;
let accessGateReady = false;
const PAGE_BOOT_TS = Date.now();

function syncCurrentTheme(root = document) {
  const themeId = window.UserStore?.getTheme?.() || localStorage.getItem("boshen_active_theme") || "academy";
  applyTheme(themeId, root);
}

function navigateTo(moduleId) {
  if (!moduleId) return;
  const targetHash = `#${moduleId}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = moduleId;
  } else {
    loadModule(moduleId);
  }
}

function renderNav() {
  const desktopNav = document.getElementById("desktop-nav-menu");
  const mobileNav = document.getElementById("mobile-nav-menu");
  const navModules = MODULES.filter((m) => m.showInNav);

  if (desktopNav) {
    desktopNav.innerHTML = navModules.map((mod) => `
      <button type="button" class="desktop-nav-btn flex items-center gap-1.5 text-xs lg:text-sm whitespace-nowrap cursor-pointer" data-id="${mod.id}">
        <i class="fa-solid ${mod.icon} text-xs opacity-80"></i>
        <span>${mod.name}</span>
      </button>
    `).join("");

    desktopNav.onclick = (e) => {
      const btn = e.target.closest(".desktop-nav-btn");
      if (btn) navigateTo(btn.getAttribute("data-id"));
    };
  }

  if (mobileNav) {
    mobileNav.innerHTML = navModules.map((mod) => `
      <button type="button" class="mobile-nav-btn flex-1 flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold text-mutedText transition-all cursor-pointer" data-id="${mod.id}">
        <i class="fa-solid ${mod.icon} text-sm mb-0.5"></i>
        <span>${mod.shortName || mod.name}</span>
      </button>
    `).join("");

    mobileNav.onclick = (e) => {
      const btn = e.target.closest(".mobile-nav-btn");
      if (btn) navigateTo(btn.getAttribute("data-id"));
    };
  }
}

function updateNavActiveState(activeId) {
  const mod = MODULES.find((m) => m.id === activeId);
  const highlightId = mod?.parent || activeId;

  document.querySelectorAll(".desktop-nav-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.getAttribute("data-id") === highlightId);
  });

  document.querySelectorAll(".mobile-nav-btn").forEach((btn) => {
    const isAct = btn.getAttribute("data-id") === highlightId;
    btn.classList.toggle("text-cinnabar", isAct);
    btn.classList.toggle("bg-amber-50/90", isAct);
    btn.classList.toggle("text-mutedText", !isAct);
  });
}

async function loadModule(rawId) {
  const moduleId = MODULES.some((m) => m.id === rawId) ? rawId : "home";
  const modConfig = MODULES.find((m) => m.id === moduleId);
  const container = document.getElementById("app-view");
  if (!container || !modConfig) return;

  stopEnglishSpeech();
  if (currentModule && typeof currentModule.destroy === "function") {
    try { currentModule.destroy(); } catch {}
  }

  container.innerHTML = `
    <div class="flex flex-col items-center justify-center py-20 text-mutedText">
      <div class="w-9 h-9 border-4 border-stone-200 border-t-indigoInk rounded-full animate-spin mb-3"></div>
      <p class="text-sm font-bold">正在開啟「${modConfig.name}」...</p>
    </div>
  `;

  try {
    const moduleExports = await import(`${modConfig.path}?v=${PAGE_BOOT_TS}`);
    currentModule = moduleExports.default;

    if (currentModule && typeof currentModule.init === "function") {
      await currentModule.init(container);
    }

    syncCurrentTheme(container);
    syncAuthHeaderButton();
    updateNavActiveState(moduleId);
    window.scrollTo({ top: 0, behavior: "instant" });
  } catch (error) {
    console.error(`載入模組失敗 [${moduleId}]:`, error);
    container.innerHTML = `
      <div class="academy-card p-8 text-center space-y-3 my-8">
        <i class="fa-solid fa-triangle-exclamation text-3xl text-cinnabar"></i>
        <p class="font-bold text-indigoInk">載入「${modConfig.name}」時發生錯誤</p>
        <p class="text-xs text-mutedText">${String(error?.message || error)}</p>
        <button type="button" onclick="window.location.hash='home'" class="px-5 py-2 rounded-xl bg-indigoInk text-white text-xs font-black cursor-pointer">回到首頁</button>
      </div>
    `;
  }
}

async function initRouter() {
  renderNav();
  initTopBarMuteButton();
  initGlobalEnglishSpeech();
  initGlobalWordDetailModal();
  syncCurrentTheme(document);
  initThemeObserver(document.getElementById("app-view"));

  await ensureAccessReady();
  accessGateReady = true;

  const initialHash = window.location.hash.replace("#", "") || "home";
  loadModule(initialHash);
}

window.reloadCurrentModule = () => {
  if (!accessGateReady) return;
  const currentHash = window.location.hash.replace("#", "") || "home";
  loadModule(currentHash);
};

window.addEventListener("hashchange", () => {
  if (!accessGateReady) return;
  const target = window.location.hash.replace("#", "") || "home";
  loadModule(target);
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initRouter);
} else {
  initRouter();
}

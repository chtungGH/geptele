// assets/js/themes.js
// 玩轉 GEPT 英檢學院 — 英倫牛津學院風 (academy) ＋ 劍橋常春藤護眼 (celadon)

export const DEFAULT_THEME = "academy";

export const THEMES = {
  academy: {
    id: "academy",
    name: "英倫牛津學院",
    badge: "預設主題",
    description: "霧白方格筆記紙搭配牛津海軍藍、皇家紅與蜂蜜金校徽，清新專業有質感。",
    preview: { bg: "#F5F7FA", card: "#FFFFFF", accent: "#1B365D", text: "#C6362F" }
  },
  celadon: {
    id: "celadon",
    name: "劍橋常春藤護眼",
    badge: "清新護眼",
    description: "晨霧薄荷方格底色與深松林綠重點，長時間背單字舒適無疲勞。",
    preview: { bg: "#F3F8F6", card: "#FFFFFF", accent: "#184A40", text: "#C89228" }
  }
};

export function isValidTheme(themeId) {
  return Boolean(themeId && Object.prototype.hasOwnProperty.call(THEMES, themeId));
}

export function normalizeThemeId(themeId) {
  const clean = String(themeId || "").trim();
  if (isValidTheme(clean)) return clean;
  return DEFAULT_THEME;
}

export function getThemeConfig(themeId) {
  return THEMES[normalizeThemeId(themeId)] || THEMES[DEFAULT_THEME];
}

export function applyTheme(themeId, _root = document) {
  const safeId = normalizeThemeId(themeId);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.theme = safeId;
  }
  return safeId;
}

export function initThemeObserver(_target = null) {
  const saved = window.UserStore?.getTheme?.() || localStorage.getItem("boshen_active_theme") || DEFAULT_THEME;
  applyTheme(saved);
}

if (typeof window !== "undefined") {
  window.applyTheme = applyTheme;
  window.ThemeManager = {
    DEFAULT_THEME,
    THEMES,
    isValidTheme,
    normalizeThemeId,
    getThemeConfig,
    applyTheme
  };
}

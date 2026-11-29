import { BRAND } from "../brand";

export const THEME_STORAGE_KEY = "ems-theme";
export const THEME_OPTIONS = ["light", "dark", "system"];

export function readTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_OPTIONS.includes(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

export function systemPrefersDark() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

export function applyTheme(theme, systemDark = systemPrefersDark()) {
  const resolved = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolved === "dark" ? BRAND.colors.navy : BRAND.colors.teal);
  return resolved;
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ThemeContext } from "./useTheme";
import { applyTheme, readTheme, systemPrefersDark, THEME_OPTIONS, THEME_STORAGE_KEY } from "./theme";
import { refreshChartTheme } from "./chartTheme";

export default function ThemeProvider({ children }) {
  const [theme, updateTheme] = useState(readTheme);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  const setTheme = useCallback((value) => {
    if (THEME_OPTIONS.includes(value)) updateTheme(value);
  }, []);
  const toggleTheme = useCallback(() => updateTheme(resolvedTheme === "dark" ? "light" : "dark"), [resolvedTheme]);

  useLayoutEffect(() => {
    applyTheme(theme, systemDark);
    try { window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* Storage can be unavailable in private browsing. */ }
    refreshChartTheme();
  }, [theme, systemDark]);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onSystemChange = (event) => setSystemDark(event.matches);
    const onStorageChange = (event) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) updateTheme(readTheme());
    };
    media?.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorageChange);
    window.addEventListener("beforeprint", refreshChartTheme);
    window.addEventListener("afterprint", refreshChartTheme);
    return () => {
      media?.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorageChange);
      window.removeEventListener("beforeprint", refreshChartTheme);
      window.removeEventListener("afterprint", refreshChartTheme);
    };
  }, []);

  const value = useMemo(() => ({ theme, resolvedTheme, isDark: resolvedTheme === "dark", setTheme, toggleTheme }), [theme, resolvedTheme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

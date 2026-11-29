import { ChevronDown, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "./useTheme";

export default function ThemeSwitcher({ className = "" }) {
  const { theme, setTheme } = useTheme();
  const Icon = theme === "system" ? Monitor : theme === "dark" ? Moon : Sun;
  return (
    <label className={`app-theme-control ${className}`} title="Appearance">
      <Icon size={16} className="app-theme-icon" aria-hidden="true" />
      <span className="sr-only">Color theme</span>
      <select className="app-theme-select" aria-label="Color theme" value={theme} onChange={(event) => setTheme(event.target.value)}>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
        <option value="system">System</option>
      </select>
      <ChevronDown size={12} className="app-theme-chevron" aria-hidden="true" />
    </label>
  );
}

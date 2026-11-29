import { useId } from "react";
import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { useTheme } from "./useTheme";

const options = [
  { value: "light", label: "Light", icon: Sun, description: "A clean, bright workspace." },
  { value: "dark", label: "Dark", icon: Moon, description: "A calm, low-light workspace." },
  { value: "system", label: "System", icon: Monitor, description: "Follow your device?s appearance." },
];

export default function ThemePreferences() {
  const { theme, setTheme } = useTheme();
  const name = useId();
  return (
    <section className="app-appearance-panel" aria-labelledby={`${name}-heading`}>
      <div className="app-appearance-heading"><span><Palette size={18} /></span><div><h2 id={`${name}-heading`}>Appearance</h2><p>Choose how the system looks on this device. Your preference is saved automatically.</p></div></div>
      <fieldset className="app-appearance-options"><legend className="sr-only">Color theme</legend>
        {options.map(({ value, label, icon: Icon, description }) => (
          <label className="app-appearance-option" data-selected={theme === value} key={value}>
            <input className="sr-only" type="radio" name={name} value={value} checked={theme === value} onChange={() => setTheme(value)} />
            <span className={`app-theme-preview app-preview-${value}`} aria-hidden="true"><span className="app-preview-sidebar" /><span className="app-preview-content"><i /><span><i /><i /><i /></span><i /></span></span>
            <span className="app-appearance-option-title"><Icon size={15} /><strong>{label}</strong>{theme === value && <Check size={15} />}</span><small>{description}</small>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { ToastContext } from "../../hooks/useToast";
import { formatApiError } from "../../utils/apiErrors";
import "./toast.css";

const tones = {
  success: { icon: CheckCircle2, title: "Success", duration: 5000 },
  error: { icon: AlertCircle, title: "Something went wrong", duration: 9000 },
  warning: { icon: TriangleAlert, title: "Please note", duration: 8000 },
  info: { icon: Info, title: "Notice", duration: 5000 },
};

function ToastCard({ toast, onDismiss }) {
  const tone = tones[toast.type];
  const Icon = tone.icon;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [windowHidden, setWindowHidden] = useState(document.hidden);
  const remaining = useRef(tone.duration);
  const paused = hovered || focused || windowHidden;

  useEffect(() => {
    const updateVisibility = () => setWindowHidden(document.hidden);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused, onDismiss, toast.id]);

  return (
    <div
      className={`app-toast app-toast-${toast.type}`}
      role={toast.type === "error" ? "alert" : "status"}
      aria-atomic="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <span className="app-toast-icon" aria-hidden="true"><Icon size={20} /></span>
      <div className="app-toast-copy">
        <p className="app-toast-title">{tone.title}</p>
        <p className="app-toast-message">{toast.message}</p>
      </div>
      <button type="button" className="app-toast-dismiss" aria-label="Dismiss notification" onClick={() => onDismiss(toast.id)}>
        <X size={16} aria-hidden="true" />
      </button>
      <span className="app-toast-progress" aria-hidden="true" style={{ animationDuration: `${tone.duration}ms`, animationPlayState: paused ? "paused" : "running" }} />
    </div>
  );
}

export default function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [portalTarget, setPortalTarget] = useState(document.body);
  useEffect(() => {
    const updateTarget = () => {
      const dialogs = document.querySelectorAll("dialog[open]");
      setPortalTarget(dialogs[dialogs.length - 1] || document.body);
    };
    const observer = new MutationObserver(updateTarget);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    updateTarget();
    return () => observer.disconnect();
  }, []);
  const nextId = useRef(0);
  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  const notify = useCallback((message, type = "success") => {
    if (!message) return;
    const text = typeof message === "string" ? message : formatApiError(message);
    const id = ++nextId.current;
    setToasts((current) => [...current, {
      id,
      message: text,
      type: tones[type] ? type : "info",
    }].slice(-4));
    return id;
  }, []);
  const context = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);

  return (
    <ToastContext.Provider value={context}>
      {children}
      {createPortal(
        <div className="app-toast-viewport" role="region" aria-label="Notifications">
          {toasts.map((toast) => <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />)}
        </div>,
        portalTarget,
      )}
    </ToastContext.Provider>
  );
}


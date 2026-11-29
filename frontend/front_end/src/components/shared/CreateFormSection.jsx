import { useEffect, useId, useRef } from "react";
import { Plus, X } from "lucide-react";

export default function CreateFormSection({ label, open, onOpenChange, busy = false, className = "", contentClassName = "", children }) {
  const contentId = useId();
  const content = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (open) content.current?.querySelector("input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)")?.focus();
  }, [open]);

  const toggle = () => {
    onOpenChange(!open);
    if (open) trigger.current?.focus();
  };

  return (
    <section className={`space-y-3 ${className}`} data-create-section={label}>
      <div className="flex justify-end">
        <button
          ref={trigger}
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          disabled={busy}
          onClick={toggle}
          className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md bg-cyan-700 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 disabled:opacity-50"
        >
          {open ? <X size={15} /> : <Plus size={15} />}
          {open ? "Close form" : label}
        </button>
      </div>
      <div id={contentId} ref={content} hidden={!open} style={open ? undefined : { display: "none" }} className={`min-h-0 ${contentClassName}`}>{children}</div>
    </section>
  );
}

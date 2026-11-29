import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowDownUp, Clock3, CornerDownLeft, FileSearch, Search, X } from "lucide-react";
import { AuthContext } from "../../../AuthProvider";
import { buildSearchPages } from "./pageSearchCatalog";
import { normalizeSearchText, safeRecentPaths, searchPages } from "./pageSearchUtils";
import "./page-search.css";

const compactQuery = "(max-width: 767px)";

function readRecents(key) {
  try { return safeRecentPaths(JSON.parse(window.localStorage.getItem(key) || "[]")); } catch { return []; }
}

function Highlight({ text, query }) {
  const terms = [...new Set(normalizeSearchText(query).split(" ").filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  const expression = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return String(text).split(expression).map((part, index) => terms.includes(normalizeSearchText(part)) ? <mark key={index}>{part}</mark> : part);
}

export default function PageSearch({ navigation, portal = "admin" }) {
  const { can, user, tenant } = useContext(AuthContext);
  const location = useLocation();
  const navigate = useNavigate();
  const id = useId();
  const root = useRef(null);
  const input = useRef(null);
  const trigger = useRef(null);
  const ignoreFocus = useRef(false);
  const selectOnOpen = useRef(false);
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const [position, setPosition] = useState(null);
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const storageKey = `ems-page-search:${encodeURIComponent(tenant?.id || user?.tenant?.id || "global")}:${encodeURIComponent(user?.id || user?.username || "account")}:${portal}`;
  const [recents, setRecents] = useState(() => readRecents(storageKey));
  const pages = useMemo(() => buildSearchPages(navigation, can, portal), [navigation, can, portal]);
  const sections = useMemo(() => [...new Set(pages.map((page) => page.group))].sort(), [pages]);
  const recentPages = useMemo(() => recents.map((path) => pages.find((page) => page.path === path)).filter(Boolean), [recents, pages]);
  const searching = Boolean(query.trim()) || section !== "all";
  const groups = useMemo(() => {
    if (searching) return [{ label: "Results", pages: searchPages(pages, query, section) }];
    const recentPaths = new Set(recentPages.map((page) => page.path));
    return [
      { label: "Recent pages", recent: true, pages: recentPages },
      { label: "Quick access", pages: searchPages(pages, "").filter((page) => !recentPaths.has(page.path)).slice(0, 7) },
    ].filter((group) => group.pages.length);
  }, [pages, query, section, searching, recentPages]);
  const results = useMemo(() => groups.flatMap((group) => group.pages), [groups]);
  const selectedIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;
  const selected = results[selectedIndex];
  const selectedPath = selected?.path;
  const apple = /Mac|iPhone|iPad/.test(window.navigator.platform || "");

  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => { setRecents(readRecents(storageKey)); }, [storageKey]);
  useEffect(() => {
    setOpen(false);
    setQuery("");
    setSection("all");
    setActiveIndex(0);
  }, [location.pathname]);
  useEffect(() => {
    const shortcut = (event) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.key.toLowerCase() !== "k" || event.isComposing) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      if (open) {
        input.current?.focus();
        input.current?.select();
      } else {
        selectOnOpen.current = true;
        setOpen(true);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = root.current;
    const update = () => {
      const bounds = anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportWidth = document.documentElement.clientWidth;
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const width = compact ? viewportWidth - 16 : Math.min(Math.max(bounds.width, 360), viewportWidth - 16);
      const left = Math.max(8, Math.min(bounds.left, viewportWidth - width - 8)) - bounds.left;
      const headerBottom = anchor.closest("header")?.getBoundingClientRect().bottom ?? bounds.bottom;
      const gap = Math.max(8, headerBottom - bounds.bottom + 3);
      const top = bounds.height + gap;
      const maxHeight = Math.max(0, Math.min(610, bottom - bounds.top - top - 8));
      setPosition((previous) => previous?.width === width && previous?.left === left && previous?.top === top && previous?.maxHeight === maxHeight ? previous : { width, left, top, maxHeight });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(anchor);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [open, compact]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    if (selectOnOpen.current) input.current?.select();
    selectOnOpen.current = false;
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open, compact]);
  useEffect(() => {
    if (open && selectedPath) document.getElementById(`${id}-option-${selectedPath}`)?.scrollIntoView({ block: "nearest" });
  }, [open, id, selectedPath]);

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      ignoreFocus.current = true;
      (compact ? trigger.current : input.current)?.focus({ preventScroll: true });
      ignoreFocus.current = false;
    }
  };
  const choose = (page) => {
    if (!page || !pages.some((allowed) => allowed.path === page.path)) return;
    const allowedPaths = new Set(pages.map((item) => item.path));
    const next = safeRecentPaths([page.path, ...recents]).filter((path) => allowedPaths.has(path));
    setRecents(next);
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Navigation also works without browser storage. */ }
    close(true);
    setQuery("");
    setSection("all");
    setActiveIndex(0);
    if (location.pathname !== page.path) navigate(page.path);
  };
  const reset = () => {
    setQuery("");
    setSection("all");
    setActiveIndex(0);
    input.current?.focus();
  };
  const clearRecents = () => {
    setRecents([]);
    try { window.localStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
    input.current?.focus();
  };
  const keyboard = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(event.key === "ArrowDown" ? 0 : Math.max(0, results.length - 1));
      } else if (results.length) {
        setActiveIndex((selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open) choose(selected);
      else setOpen(true);
    }
  };
  const field = (
    <div className="page-search-field">
      <Search size={17} aria-hidden="true" />
      <input
        ref={input}
        className="page-search-input"
        type="search"
        role="combobox"
        aria-label="Search pages, features, or keywords"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-results` : undefined}
        aria-activedescendant={open && selected ? `${id}-option-${selected.path}` : undefined}
        value={query}
        maxLength={160}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search pages..."
        onFocus={() => { if (!ignoreFocus.current) setOpen(true); }}
        onClick={() => setOpen(true)}
        onKeyDown={keyboard}
        onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); setOpen(true); }}
      />
      {query && (
        <button type="button" className="page-search-clear" aria-label="Clear page search" onClick={() => { setQuery(""); setActiveIndex(0); input.current?.focus(); }}>
          <X size={14} />
        </button>
      )}
      {!compact && <kbd className="page-search-shortcut">{apple ? "\u2318 K" : "Ctrl K"}</kbd>}
    </div>
  );

  return (
    <div ref={root} className="page-search" data-open={open}>
      {compact ? (
        <button ref={trigger} type="button" className="page-search-trigger" aria-label="Search pages" aria-expanded={open} aria-controls={open ? `${id}-panel` : undefined} onClick={() => setOpen((value) => !value)}>
          <Search size={18} aria-hidden="true" />
        </button>
      ) : field}
      {open && (
        <div
          id={`${id}-panel`}
          className="page-search-popover"
          style={position || undefined}
          aria-label="Page search results"
          role="region"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              close(true);
            }
          }}
        >
          {compact && (
            <div className="page-search-mobile-field">
              {field}
              <button type="button" className="page-search-close" aria-label="Close page search" onClick={() => close(true)}><X size={18} /></button>
            </div>
          )}
          <div className="page-search-tools">
            <span className="page-search-results-label"><Search size={13} aria-hidden="true" />{searching ? "Results" : "Pages"}</span>
            <select aria-label="Filter pages by section" value={section} onChange={(event) => { setSection(event.target.value); setActiveIndex(0); input.current?.focus(); }}>
              <option value="all">All sections</option>
              {sections.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
            <span className="sr-only" role="status" aria-live="polite">
              {searching ? `${results.length} ${results.length === 1 ? "page" : "pages"} found` : `${pages.length} pages available`}
            </span>
          </div>
          <div className="page-search-results">
            <div id={`${id}-results`} role="listbox" aria-label="Available pages">
              {groups.map((group) => (
                <div className="page-search-group" role="group" aria-label={group.label} key={group.label}>
                  {!searching && (
                    <div className="page-search-group-heading"><span>{group.recent && <Clock3 size={11} aria-hidden="true" />}{group.label}</span></div>
                  )}
                  {group.pages.map((page) => {
                    const index = results.findIndex((item) => item.path === page.path);
                    const Icon = page.icon || FileSearch;
                    const current = location.pathname.replace(/\/+$/, "") === page.path;
                    return (
                      <button
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={index === selectedIndex}
                        id={`${id}-option-${page.path}`}
                        className={`page-search-result ${index === selectedIndex ? "is-selected" : ""}`}
                        key={page.path}
                        title={page.description}
                        onPointerMove={() => setActiveIndex(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(page)}
                      >
                        <span className="page-search-result-icon"><Icon size={16} aria-hidden="true" /></span>
                        <strong className="page-search-result-title"><Highlight text={page.label} query={query} /></strong>
                        {current && <small className="page-search-current">Current</small>}
                        <span className="page-search-result-section">{page.group} Module</span>
                        <CornerDownLeft size={14} className="page-search-enter" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            {!results.length && (
              <div className="page-search-empty">
                <FileSearch size={25} aria-hidden="true" />
                <h3>No matching pages</h3>
                <p>Try a page name or a keyword such as &quot;fees,&quot; &quot;classes,&quot; or &quot;POS.&quot;</p>
                <button type="button" onClick={reset}>Reset search</button>
              </div>
            )}
          </div>
          <div className="page-search-footer">
            <span><ArrowDownUp size={13} aria-hidden="true" /> Navigate</span>
            <span><CornerDownLeft size={13} aria-hidden="true" /> Open</span>
            <span><kbd>Esc</kbd> Close</span>
            {!searching && recentPages.length > 0 && <button type="button" className="page-search-history-clear" onClick={clearRecents}>Clear history</button>}
          </div>
        </div>
      )}
    </div>
  );
}

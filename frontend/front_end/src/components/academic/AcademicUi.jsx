import { AlertCircle, ChevronLeft, ChevronRight, Search, X } from "lucide-react";

export function AcademicSearch({ value, onChange, label, inputRef }) {
  return <label className="academic-search"><Search size={15} aria-hidden="true" /><span className="sr-only">{label}</span><input ref={inputRef} type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} />{value && <button type="button" aria-label="Clear search" onClick={() => { onChange(""); inputRef?.current?.focus(); }}><X size={13} /></button>}</label>;
}

export function AcademicState({ icon, title, description, onRetry, error = false }) {
  const Icon = icon || AlertCircle;
  return <div className={`academic-state ${error ? "is-error" : ""}`} role={error ? "alert" : undefined}><Icon size={25} aria-hidden="true" /><strong>{title}</strong>{description && <p>{description}</p>}{onRetry && <button type="button" className="academic-button" onClick={onRetry}>Try again</button>}</div>;
}

export function AcademicLoading({ label = "Loading" }) {
  return <div className="academic-loading" role="status" aria-busy="true"><span className="sr-only">{label}</span>{Array.from({ length: 4 }, (_, index) => <div key={index}><i /><span /><span /></div>)}</div>;
}

export function AcademicPagination({ page, pages, count, pageSize, onPageChange }) {
  if (pages <= 1) return null;
  return <div className="academic-pagination"><span>{(page - 1) * pageSize + 1}&ndash;{Math.min(page * pageSize, count)} of {count}</span><div><button type="button" aria-label="Previous page" className="academic-icon-button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}><ChevronLeft size={15} /></button><span>Page {page} of {pages}</span><button type="button" aria-label="Next page" className="academic-icon-button" disabled={page >= pages} onClick={() => onPageChange(page + 1)}><ChevronRight size={15} /></button></div></div>;
}

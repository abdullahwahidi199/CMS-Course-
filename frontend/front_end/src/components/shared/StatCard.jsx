export default function StatCard({
  title,
  value,
  accent = "border-sky-500",
  helper,
  icon: Icon,
  iconClassName = "bg-slate-50 text-slate-500",
}) {
  return (
    <section className="relative h-full min-w-0 overflow-hidden rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-sm">
      <span aria-hidden="true" className={`absolute inset-y-3 left-0 border-l-2 ${accent}`} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium leading-5 text-slate-500">{title}</p>
          <p className="mt-1 break-words text-xl font-semibold leading-tight tracking-tight text-slate-950 tabular-nums">{value ?? "0"}</p>
        </div>
        {Icon ? (
          <span aria-hidden="true" className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconClassName}`}>
            <Icon className="h-4 w-4" />
          </span>
        ) : null}
      </div>
      {helper ? <p className="mt-1 text-xs leading-4 text-slate-500">{helper}</p> : null}
    </section>
  );
}

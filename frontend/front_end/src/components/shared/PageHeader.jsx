export default function PageHeader({ title, description, actions }) {
  return (
    <>
      <h1 className="sr-only print:not-sr-only print:mb-2 print:text-2xl print:font-semibold print:text-gray-950">{title}</h1>
      {description || actions ? (
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {description ? <p className="text-sm text-gray-500">{description}</p> : null}
          {actions ? <div className="flex flex-wrap gap-2 sm:ml-auto">{actions}</div> : null}
        </div>
      ) : null}
    </>
  );
}

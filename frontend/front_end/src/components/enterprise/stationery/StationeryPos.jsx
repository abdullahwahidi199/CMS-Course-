import ValidatedForm from "../../shared/ValidatedForm";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Backpack, Barcode, BookOpen, Check, CheckCircle2, ChevronDown, FileText, Highlighter, LoaderCircle, Minus, Package, PenLine, Pencil, Plus, Printer, RefreshCw, Search, Shirt, ShoppingBag, ShoppingCart, SlidersHorizontal, Trash2, X } from "lucide-react";
import { calculateSaleTotals, formatPosAmount as amount, validateSale } from "./posUtils";
import "./stationery-pos.css";

const categoryInfo = {
  books: { label: "Books", icon: BookOpen, color: "#0d9488" },
  notebooks: { label: "Notebooks", icon: FileText, color: "#3b82f6" },
  pens: { label: "Pens", icon: PenLine, color: "#8b5cf6" },
  pencils: { label: "Pencils", icon: Pencil, color: "#d97706" },
  bags: { label: "Bags", icon: Backpack, color: "#ea580c" },
  uniforms: { label: "Uniforms", icon: Shirt, color: "#db2777" },
  copies: { label: "Copies", icon: FileText, color: "#64748b" },
  markers: { label: "Markers", icon: Highlighter, color: "#16a34a" },
  other: { label: "Other", icon: Package, color: "#0891b2" },
};

function QuantityControl({ line, available, onChange, disabled }) {
  const [draft, setDraft] = useState(String(line.quantity));
  useEffect(() => { setDraft(String(line.quantity)); }, [line.quantity]);
  const commit = () => {
    const next = Math.max(1, Math.min(Math.max(1, available), Math.trunc(Number(draft) || 1)));
    setDraft(String(next));
    onChange(next);
  };
  return <div className="pos-quantity">
    <button type="button" disabled={disabled || Number(line.quantity) <= 1} aria-label={`Decrease ${line.item_name} quantity`} onClick={() => onChange(Number(line.quantity) - 1)}><Minus size={13} /></button>
    <input aria-label={`Quantity for ${line.item_name}`} type="number" inputMode="numeric" min="1" max={available} step="1" required value={draft} disabled={disabled} onChange={(event) => {
      setDraft(event.target.value);
      const value = Number(event.target.value);
      if (Number.isInteger(value) && value >= 1 && value <= available) onChange(value);
    }} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter" && !event.ctrlKey) { event.preventDefault(); event.currentTarget.blur(); } }} />
    <button type="button" disabled={disabled || Number(line.quantity) >= available} aria-label={`Increase ${line.item_name} quantity`} onClick={() => onChange(Number(line.quantity) + 1)}><Plus size={13} /></button>
  </div>;
}

export default function StationeryPos({ state, actions }) {
  const { items, cart, setCart, sale, setSale, posQuery, setPosQuery, currency, canSell } = state;
  const { addToCart, clearCart, completeSale, setShowReceipt, lastSale } = actions;
  const [category, setCategory] = useState("all");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [localSaving, setSaving] = useState(false);
  const saving = localSaving || state.saleSaving;
  const [checkoutError, setCheckoutError] = useState("");
  const [feedback, setFeedback] = useState("");
  const searchRef = useRef(null);
  const cartRef = useRef(null);
  const formRef = useRef(null);
  const pending = useRef(false);
  const query = posQuery.trim().toLowerCase();
  const totals = calculateSaleTotals(cart, sale);
  const units = cart.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const validation = cart.length ? validateSale(cart, sale, items.results) : "";
  const availableCategories = useMemo(() => Object.entries(categoryInfo).filter(([key]) => items.results.some((item) => item.category === key)), [items.results]);
  const visibleItems = useMemo(() => items.results.filter((item) =>
    (category === "all" || item.category === category) &&
    (!inStockOnly || Number(item.quantity) > 0) &&
    (!query || `${item.item_name} ${item.sku || ""} ${item.barcode || ""}`.toLowerCase().includes(query))
  ).sort((a, b) => Number(Number(a.quantity) <= 0) - Number(Number(b.quantity) <= 0) || a.item_name.localeCompare(b.item_name)), [items.results, category, inStockOnly, query]);

  useEffect(() => {
    const shortcut = (event) => {
      if (event.key === "F2" && !pending.current && !document.querySelector('[role="dialog"], dialog[open]')) { event.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => { setCheckoutError(""); }, [cart, sale]);

  const add = (item) => {
    if (saving || !canSell) return;
    if (addToCart(item)) setFeedback(`${item.item_name} added to the sale.`);
  };
  const scan = (event) => {
    if (event.key === "Escape") { setPosQuery(""); return; }
    if (event.key !== "Enter" || event.ctrlKey) return;
    event.preventDefault();
    if (!query || saving) return;
    const exact = items.results.find((item) => [item.barcode, item.sku].some((value) => value && String(value).toLowerCase() === query));
    const match = exact || (visibleItems.length === 1 ? visibleItems[0] : null);
    if (match && Number(match.quantity) > 0) { add(match); setPosQuery(""); }
    else setFeedback(match ? "This product is out of stock." : "Choose a matching product, or scan its exact barcode.");
  };
  const quantity = (itemId, next) => {
    setCart((current) => current.map((line) => line.item === itemId ? { ...line, quantity: next } : line));
  };
  const submit = async (event) => {
    event.preventDefault();
    if (pending.current || saving || !canSell) return;
    if (validation || items.error || !cart.length) { setCheckoutError(validation || items.error || "Add a product to start this sale."); return; }
    pending.current = true;
    setSaving(true);
    setCheckoutError("");
    try {
      const result = await completeSale();
      if (result?.success) { setPosQuery(""); setFeedback(result.warning || "Sale completed. Your receipt is ready."); }
      else setCheckoutError(result?.error || "Could not complete this sale. Please try again.");
    } catch {
      setCheckoutError("Could not complete this sale. Please try again.");
    } finally { pending.current = false; setSaving(false); }
  };
  const reviewCart = () => { cartRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); cartRef.current?.focus({ preventScroll: true }); };

  return <div className="stationery-pos">
    <div className="pos-page-heading"><div><h1>Point of sale</h1><p>Find a product, build your sale, and complete checkout.</p></div><div className="pos-heading-actions">{lastSale && <button type="button" className="pos-button pos-button-quiet" onClick={() => setShowReceipt(true)}><Printer size={14} />Last receipt</button>}<button type="button" className="pos-cart-shortcut" onClick={reviewCart}><ShoppingBag size={15} /><span>{units} {units === 1 ? "item" : "items"}</span><strong>{currency} {amount(Math.max(0, totals.total))}</strong></button></div></div>
    <ValidatedForm ref={formRef} onSubmit={submit} className="pos-main" onKeyDown={(event) => {
      if (event.key === "Enter" && event.ctrlKey) { event.preventDefault(); if (!saving) formRef.current?.requestSubmit(); }
      else if (event.key === "Enter" && event.target.tagName !== "BUTTON") event.preventDefault();
    }}>
      <section className="pos-catalog" aria-labelledby="pos-products-heading">
        <div className="pos-catalog-toolbar"><div className="pos-panel-heading"><div><h2 id="pos-products-heading">Products <span className="pos-count">{items.results.length}</span></h2><p>Search by name, SKU or barcode</p></div><button className="pos-icon-button" type="button" aria-label="Refresh products" title="Refresh products" disabled={items.loading || saving} onClick={() => items.refetch().catch(() => {})}><RefreshCw size={15} className={items.loading ? "pos-spinning" : undefined} /></button></div>
          <label className="pos-search"><Search size={17} aria-hidden="true" /><span className="sr-only">Search products or scan a barcode</span><input ref={searchRef} value={posQuery} disabled={saving} onChange={(event) => setPosQuery(event.target.value)} onKeyDown={scan} placeholder="Search products or scan barcode?" autoComplete="off" spellCheck={false} />{posQuery ? <button type="button" className="pos-search-clear" aria-label="Clear product search" onClick={() => { setPosQuery(""); searchRef.current?.focus(); }}><X size={15} /></button> : <kbd>F2</kbd>}</label>
          <div className="pos-categories" aria-label="Product categories"><button type="button" className={category === "all" ? "is-active" : undefined} aria-pressed={category === "all"} onClick={() => setCategory("all")}><Package size={13} />All products</button>{availableCategories.map(([key, info]) => <button type="button" key={key} className={category === key ? "is-active" : undefined} aria-pressed={category === key} onClick={() => setCategory(key)}>{info.label}</button>)}</div>
        </div>
        <div className="pos-results-bar"><span>{visibleItems.length} {visibleItems.length === 1 ? "product" : "products"}{query && " found"}</span><label><input type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} />In stock only</label></div>
        {items.error && <div className="pos-inline-alert" role="alert"><AlertCircle size={15} /><span>Could not refresh products. {items.error}</span></div>}
        <div className="pos-products-grid" aria-busy={items.loading}>
          {items.loading && !items.results.length ? Array.from({ length: 6 }, (_, index) => <div key={index} className="pos-product-skeleton" />) : visibleItems.length ? visibleItems.map((item) => {
            const info = categoryInfo[item.category] || categoryInfo.other;
            const Icon = info.icon;
            const selected = Number(cart.find((line) => line.item === item.id)?.quantity || 0);
            const stock = Number(item.quantity || 0);
            const out = stock <= 0;
            const limit = selected >= stock;
            const low = !out && stock <= Number(item.minimum_stock || 0);
            return <button type="button" key={item.id} className={`pos-product ${selected ? "is-in-cart" : ""} ${out ? "is-unavailable" : ""}`} style={{ "--pos-category-tone": info.color }} disabled={out || limit || saving || !canSell} aria-label={`Add ${item.item_name} to sale`} onClick={() => add(item)}>
              <div className="pos-product-top"><span className="pos-product-icon"><Icon size={22} aria-hidden="true" /></span>{selected > 0 ? <span className="pos-in-cart"><Check size={11} />{selected} in sale</span> : <span className={`pos-stock ${out ? "is-out" : low ? "is-low" : ""}`}>{out ? "Out of stock" : low ? `Only ${stock} left` : `${stock} in stock`}</span>}</div>
              <span className="pos-product-name">{item.item_name}</span><span className="pos-product-code">{item.sku || item.barcode || info.label}</span>
              <span className="pos-product-bottom"><strong><small>{currency}</small> {amount(item.selling_price)}</strong><span className="pos-product-add" aria-hidden="true">{limit && !out ? <Check size={15} /> : <Plus size={16} />}</span></span>
            </button>;
          }) : <div className="pos-empty-products"><span><Search size={27} /></span><h3>{items.results.length ? "No matching products" : "Your products will appear here"}</h3><p>{items.results.length ? "Try another search or category, or turn off the stock filter." : "Add products in the Products tab to start selling."}</p>{(query || category !== "all" || inStockOnly) && <button type="button" className="pos-button pos-button-quiet" onClick={() => { setPosQuery(""); setCategory("all"); setInStockOnly(false); }}>Reset filters</button>}</div>}
        </div>
        <div className="pos-catalog-footnote"><Barcode size={14} /><span>Scan a barcode and press Enter to add a product.</span></div>
      </section>
      <aside className="pos-cart" aria-labelledby="pos-cart-heading">
        <div className="pos-panel-heading pos-cart-header"><div><h2 id="pos-cart-heading" ref={cartRef} tabIndex={-1}><ShoppingBag size={17} />Current sale <span className="pos-count">{cart.length}</span></h2><p>{cart.length ? `${units} ${units === 1 ? "item" : "items"} ready for review` : "Add your first product to get started"}</p></div><button type="button" className="pos-clear-sale" disabled={!cart.length || saving} onClick={clearCart} aria-label="Clear current sale"><Trash2 size={13} /><span>Clear</span></button></div>
        <div className="pos-cart-lines" aria-busy={saving}>{cart.length ? cart.map((line) => {
          const product = items.results.find((item) => item.id === line.item);
          const available = Number(product?.quantity || 0);
          const lineTotal = calculateSaleTotals([line]).total;
          return <div key={line.item} className="pos-cart-line"><div className="pos-cart-line-heading"><strong>{line.item_name}</strong><button type="button" className="pos-remove-line" aria-label={`Remove ${line.item_name}`} disabled={saving} onClick={() => setCart((current) => current.filter((row) => row.item !== line.item))}><X size={14} /></button></div><div className="pos-cart-line-details"><span>{amount(line.price)} each</span><QuantityControl line={line} available={available} disabled={saving} onChange={(next) => quantity(line.item, next)} /><strong>{amount(lineTotal)}</strong></div></div>;
        }) : <div className="pos-empty-cart"><span><ShoppingCart size={31} /></span><h3>Your sale starts here</h3><p>Select a product or scan its barcode.<br />Selected items will appear in this sale.</p></div>}</div>
        <div className="pos-checkout">
          <details className="pos-adjustments"><summary><span><SlidersHorizontal size={14} />Discount & tax</span><span>{Number(sale.discount) || Number(sale.tax) ? "Applied" : "Optional"}<ChevronDown size={13} /></span></summary><div><label><span>Discount ({currency})</span><input className="pos-input" type="number" min="0" max={Math.max(0, totals.subtotal)} step="0.01" value={sale.discount} disabled={saving} onChange={(event) => setSale((current) => ({ ...current, discount: event.target.value }))} /></label><label><span>Tax ({currency})</span><input className="pos-input" type="number" min="0" step="0.01" value={sale.tax} disabled={saving} onChange={(event) => setSale((current) => ({ ...current, tax: event.target.value }))} /></label></div></details>
          <label className="pos-payment"><span>Payment status</span><span className="pos-select-wrap"><select className="pos-input" value={sale.payment_status} disabled={saving} onChange={(event) => setSale((current) => ({ ...current, payment_status: event.target.value }))}><option value="paid">Paid</option><option value="pending">Unpaid</option><option value="partial">Partially paid</option></select><ChevronDown size={13} /></span></label>
          <dl className="pos-totals"><div><dt>Subtotal</dt><dd>{amount(totals.subtotal)}</dd></div>{totals.discount > 0 && <div><dt>Discount</dt><dd className="pos-discount-amount">?{amount(totals.discount)}</dd></div>}{totals.tax > 0 && <div><dt>Tax</dt><dd>+{amount(totals.tax)}</dd></div>}<div className="pos-grand-total"><dt>Total<small>{currency}</small></dt><dd>{amount(Math.max(0, totals.total))}</dd></div></dl>
          {(validation || checkoutError || !canSell) && <div className="pos-inline-alert" role="alert"><AlertCircle size={15} /><span>{!canSell ? "Your account does not have permission to create sales." : checkoutError || validation}</span></div>}
          <button type="submit" className="pos-complete-button" disabled={!cart.length || saving || Boolean(validation) || Boolean(items.error) || !canSell}>{saving ? <><LoaderCircle size={17} className="pos-spinning" />Completing sale?</> : <><CheckCircle2 size={17} /><span>{sale.payment_status === "paid" ? "Complete sale" : "Record sale"}</span><strong>{currency} {amount(Math.max(0, totals.total))}</strong></>}</button>
          <p className="pos-checkout-hint">{saving ? "Please wait for the sale confirmation." : "A receipt is created when the sale is completed."}<kbd>Ctrl ?</kbd></p>
        </div>
      </aside>
    </ValidatedForm>
    <p className="pos-feedback" role="status" aria-live="polite">{feedback || "Ready for your next sale."}</p>
  </div>;
}

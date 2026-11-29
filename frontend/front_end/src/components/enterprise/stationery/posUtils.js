export function toMinorUnits(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) : NaN;
}

export function calculateSaleTotals(cart, sale = {}) {
  const subtotal = cart.reduce((sum, line) => sum + toMinorUnits(line.price) * Number(line.quantity) - toMinorUnits(line.discount) + toMinorUnits(line.tax), 0);
  const discount = toMinorUnits(sale.discount);
  const tax = toMinorUnits(sale.tax);
  return { subtotal: subtotal / 100, discount: discount / 100, tax: tax / 100, total: (subtotal - discount + tax) / 100 };
}

export function validateSale(cart, sale, inventory) {
  if (!cart.length) return "Add a product to start this sale.";
  for (const line of cart) {
    const product = inventory.find((item) => item.id === line.item);
    const quantity = Number(line.quantity);
    if (!product) return `${line.item_name} is no longer available. Remove it from this sale.`;
    if (!Number.isSafeInteger(quantity) || quantity < 1) return `Enter a whole quantity of at least 1 for ${line.item_name}.`;
    if (quantity > Number(product.quantity || 0)) return `Only ${Number(product.quantity || 0)} of ${line.item_name} are available. Reduce the quantity or remove it.`;
    for (const field of ["price", "discount", "tax"]) {
      const amount = toMinorUnits(line[field]);
      if (!Number.isSafeInteger(amount) || amount < 0) return `Check the price and adjustments for ${line.item_name}.`;
    }
    if (toMinorUnits(line.discount) > toMinorUnits(line.price) * quantity) return `The discount for ${line.item_name} exceeds its value.`;
  }
  for (const field of ["discount", "tax"]) {
    const amount = toMinorUnits(sale[field]);
    if (!Number.isSafeInteger(amount) || amount < 0) return `Enter a valid, non-negative ${field} amount.`;
  }
  const totals = calculateSaleTotals(cart, sale);
  if (!Number.isSafeInteger(toMinorUnits(totals.total))) return "The sale amount is too large. Please reduce this order.";
  if (toMinorUnits(totals.discount) > toMinorUnits(totals.subtotal)) return "Discount cannot exceed the subtotal.";
  if (!["paid", "pending", "partial"].includes(sale.payment_status)) return "Choose a payment status.";
  return "";
}

export function formatPosAmount(value) {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(Number(value)) ? Number(value) : 0);
}

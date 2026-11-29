import test from "node:test";
import assert from "node:assert/strict";
import { calculateSaleTotals, validateSale } from "./posUtils.js";

const inventory = [{ id: 1, quantity: 10, item_name: "Pen" }];
const line = { item: 1, item_name: "Pen", quantity: 3, price: "0.10", discount: 0, tax: 0 };
const sale = { discount: "0", tax: "0", payment_status: "paid" };

test("totals use minor units so decimal prices and adjustments remain exact", () => {
  assert.deepEqual(calculateSaleTotals([line], { discount: "0.10", tax: "0.05" }), { subtotal: 0.3, discount: 0.1, tax: 0.05, total: 0.25 });
  assert.equal(calculateSaleTotals([{ ...line, quantity: 2, price: "12.35", discount: "0.20", tax: "0.10" }], sale).total, 24.6);
});
test("a valid paid, unpaid or partial sale is accepted", () => {
  for (const payment_status of ["paid", "pending", "partial"]) assert.equal(validateSale([line], { ...sale, payment_status }, inventory), "");
});
test("latest stock is checked instead of the old cart snapshot", () => {
  assert.match(validateSale([{ ...line, available: 20 }], sale, [{ ...inventory[0], quantity: 2 }]), /Only 2/);
  assert.match(validateSale([line], sale, []), /no longer available/);
});
test("empty carts, fractional quantities and invalid prices cannot be submitted", () => {
  assert.match(validateSale([], sale, inventory), /Add a product/);
  assert.match(validateSale([{ ...line, quantity: 1.5 }], sale, inventory), /whole quantity/);
  assert.match(validateSale([{ ...line, price: "NaN" }], sale, inventory), /Check the price/);
  assert.match(validateSale([{ ...line, price: -1 }], sale, inventory), /Check the price/);
});
test("invalid discounts and taxes are rejected before checkout", () => {
  assert.match(validateSale([line], { ...sale, discount: "1" }, inventory), /cannot exceed/);
  assert.match(validateSale([line], { ...sale, tax: "-1" }, inventory), /non-negative tax/);
  assert.match(validateSale([line], { ...sale, discount: "NaN" }, inventory), /non-negative discount/);
  assert.match(validateSale([line], { ...sale, payment_status: "cancelled" }, inventory), /Choose a payment status/);
});

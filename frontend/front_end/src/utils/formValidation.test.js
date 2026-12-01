import test from "node:test";
import assert from "node:assert/strict";
import { fieldError, sameFieldErrors, validateFields } from "./formValidation.js";
import { formatApiError, getApiErrorMessages } from "./apiErrors.js";

function field(options = {}) {
  const { validity = {}, attrs = {}, ...rest } = options;
  return {
    value: "", name: "title", type: "text", willValidate: true, required: false,
    minLength: -1, maxLength: -1, validity, getAttribute: (key) => attrs[key] || null,
    ...rest,
  };
}

test("required fields reject empty and whitespace-only text", () => {
  assert.equal(fieldError(field({ required: true })), "title is required.");
  assert.equal(fieldError(field({ required: true, value: "   " })), "title is required.");
  assert.equal(fieldError(field({ required: true, value: "  Algebra  " })), "");
});

test("optional empty fields and disabled fields are ignored", () => {
  assert.equal(fieldError(field({ minLength: 6 })), "");
  assert.equal(fieldError(field({ disabled: true, required: true })), "");
  assert.equal(fieldError(field({ willValidate: false, required: true })), "");
  assert.equal(fieldError(field({ matches: () => true, required: true })), "");
});

test("email errors use the field's readable label", () => {
  assert.equal(fieldError(field({ type: "email", value: "wrong", validity: { typeMismatch: true }, attrs: { "aria-label": "Email address" } })), "Email address: Enter a valid email address.");
});

test("controlled values are checked for minimum and maximum length", () => {
  assert.equal(fieldError(field({ name: "Password", value: "123", minLength: 6 })), "Password: Use at least 6 characters.");
  assert.equal(fieldError(field({ value: "abcd", maxLength: 3 })), "title: Use no more than 3 characters.");
});

test("numeric limits and decimal precision give readable errors", () => {
  assert.equal(fieldError(field({ type: "number", validity: { badInput: true } })), "title: Enter a valid number.");
  assert.match(fieldError(field({ value: "-1", min: "0", validity: { rangeUnderflow: true } })), /0 or more/);
  assert.match(fieldError(field({ value: "101", max: "100", validity: { rangeOverflow: true } })), /100 or less/);
  assert.match(fieldError(field({ value: "1.234", step: "0.01", validity: { stepMismatch: true } })), /increments of 0.01/);
});

test("required checkbox uses checked validity rather than its value", () => {
  assert.equal(fieldError(field({ type: "checkbox", required: true, value: "on", validity: { valueMissing: true } })), "title: Please check this option.");
  assert.equal(fieldError(field({ type: "checkbox", required: true, value: "on" })), "");
});

test("custom cross-field and calendar errors take priority", () => {
  assert.equal(fieldError(field({ attrs: { "data-validation-error": "Passwords must match." }, value: "123456" })), "title: Passwords must match.");
  assert.match(fieldError(field({ value: "bad", validity: { patternMismatch: true }, attrs: { title: "Use letters and numbers." } })), /Use letters and numbers/);
});

test("validation can check every field or just fields already touched", () => {
  const first = field({ required: true });
  const second = field({ name: "email", required: true });
  const form = { elements: [first, second, field()] };
  assert.equal(validateFields(form).length, 2);
  assert.deepEqual(validateFields(form, new Set([second])), [{ element: second, message: "email is required." }]);
  assert.ok(sameFieldErrors(validateFields(form), validateFields(form)));
  assert.equal(sameFieldErrors(validateFields(form), []), false);
});

test("backend errors preserve nested field context without raw JSON", () => {
  const error = { response: { data: { student: { email: ["Enter a valid email address."] }, detail: "Please correct these fields.", code: "invalid" } } };
  assert.deepEqual(getApiErrorMessages(error), ["Student / Email: Enter a valid email address.", "Please correct these fields."]);
  assert.equal(formatApiError(JSON.stringify({ username: ["Already exists."] })), "Username: Already exists.");
});

test("network errors, empty responses and repeated messages are handled", () => {
  assert.equal(formatApiError(new Error("Network Error")), "Network Error");
  assert.equal(formatApiError({}, "Could not save."), "Could not save.");
  assert.deepEqual(getApiErrorMessages(["Try again.", "Try again."]), ["Try again."]);
  assert.deepEqual(getApiErrorMessages(null), []);
});

test("code and status field errors are retained", () => {
  assert.deepEqual(getApiErrorMessages({ code: ["Already exists."], status: ["Select a valid status."] }), ["Code: Already exists.", "Status: Select a valid status."]);
});

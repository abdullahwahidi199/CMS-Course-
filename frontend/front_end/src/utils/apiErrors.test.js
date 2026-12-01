import test from "node:test";
import assert from "node:assert/strict";
import { formatApiError, getApiErrorMessages } from "./apiErrors.js";

const debugPage = '<!DOCTYPE html><html lang="en"><head><title>NotSupportedError at /api/promotions/</title></head><body>Database traceback</body></html>';

test("promotion errors do not expose an HTML database debug page", () => {
  const error = { response: { status: 500, data: debugPage } };
  assert.equal(formatApiError(error, "Could not promote student. Please try again."), "Could not promote student. Please try again.");
});

test("inline errors show a readable message for HTML server responses", () => {
  assert.deepEqual(getApiErrorMessages({ response: { status: 500, data: debugPage } }), ["The server could not complete this request. Please try again."]);
  assert.deepEqual(getApiErrorMessages("<html><body>Service unavailable</body></html>"), ["The server could not complete this request. Please try again."]);
});

test("structured promotion validation errors remain useful", () => {
  assert.equal(formatApiError({ response: { status: 400, data: { source_enrollment: ["Select an active enrollment belonging to this student."] } } }), "Source enrollment: Select an active enrollment belonging to this student.");
});

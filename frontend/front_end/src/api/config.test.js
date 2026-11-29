import assert from "node:assert/strict";
import { test } from "node:test";
import { API_BASE_URL, apiOrigin, resolveApiBaseUrl } from "./config.js";
import { mediaUrl } from "../utils/mediaUrl.js";

test("an unset API URL uses the same-origin /api/ prefix", () => {
  assert.equal(API_BASE_URL, "/api/");
  for (const value of [undefined, null, "", "  ", "/api", "/api/"]) assert.equal(resolveApiBaseUrl(value), "/api/");
});

test("one relative API configuration resolves on both production domains", () => {
  for (const hostname of ["edu.asanlink.com", "courses.asanlink.com"]) {
    const request = new URL(`${resolveApiBaseUrl() }token/`, `https://${hostname}/admin/dashboard`);
    assert.equal(request.href, `https://${hostname}/api/token/`);
  }
});

test("explicit local and cross-origin backend overrides remain supported", () => {
  for (const value of ["http://127.0.0.1:8000/api", "http://localhost:8000/api/", "https://courses.asanlink.com/api/", "https://api.example.test/custom/api"]) {
    assert.equal(resolveApiBaseUrl(value), value.replace(/\/+$/, "") + "/");
  }
  assert.equal(resolveApiBaseUrl(" /custom/api "), "/custom/api/");
});

test("ambiguous, unsafe or credential-bearing API bases are rejected", () => {
  for (const value of ["//evil.example/api", "javascript:alert(1)", "https://user:secret@api.example.test/api", "/api?secret=value", "https://api.example.test/api#token", "relative/api", "/api bad", "/api\\bad"]) {
    assert.throws(() => resolveApiBaseUrl(value), /VITE_API_URL/);
  }
});

test("media origins follow an explicit backend or stay on the incoming domain", () => {
  assert.equal(apiOrigin("/api/"), "");
  assert.equal(apiOrigin("https://api.example.test/api/"), "https://api.example.test");
  assert.equal(mediaUrl("media/photo.png"), "/media/photo.png");
  assert.equal(mediaUrl("/media/photo.png"), "/media/photo.png");
  assert.equal(mediaUrl("https://images.example.test/photo.png"), "https://images.example.test/photo.png");
  assert.equal(mediaUrl(null), "");
  assert.equal(mediaUrl({ name: "pending-upload.png" }), "");
});

test("local Vite configuration proxies API and media without allowing every host", async () => {
  const { resolveConfig } = await import("vite");
  const config = await resolveConfig({}, "serve", "development");
  assert.equal(config.server.proxy["/api"].target, "http://127.0.0.1:8000");
  assert.equal(config.server.proxy["/media"].target, "http://127.0.0.1:8000");
  assert.equal(config.server.proxy["/api"].changeOrigin, false);
  assert.notEqual(config.server.allowedHosts, true);
});

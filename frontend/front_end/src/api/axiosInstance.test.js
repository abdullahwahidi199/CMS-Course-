import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { AxiosError } from "axios";
import instance, { clearAuthStorage, getAuthTokens, getStoredTokens, storeTokens } from "./axiosInstance.js";

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
const originalAdapter = instance.defaults.adapter;
const originalBase = instance.defaults.baseURL;
const previousGlobals = Object.fromEntries(["localStorage", "sessionStorage", "window"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
function response(config, data = {}, status = 200) { return { config, data, status, statusText: String(status), headers: {} }; }
function denied(config, status = 401, data = {}) { return new AxiosError("Authentication failed", "ERR_BAD_REQUEST", config, null, response(config, data, status)); }

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: new MemoryStorage() });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: new MemoryStorage() });
  const target = new EventTarget();
  target.location = new URL("https://edu.asanlink.com/");
  Object.defineProperty(globalThis, "window", { configurable: true, value: target });
  instance.defaults.baseURL = "/api/";
});
afterEach(() => {
  instance.defaults.adapter = originalAdapter;
  instance.defaults.baseURL = originalBase;
  for (const [key, descriptor] of Object.entries(previousGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

test("login, logout and API URLs stay on whichever domain is open", async () => {
  for (const host of ["edu.asanlink.com", "courses.asanlink.com"]) {
    window.location = new URL(`https://${host}/admin/dashboard`);
    const seen = [];
    instance.defaults.adapter = async (config) => { seen.push(new URL(instance.getUri(config), window.location.href).href); return response(config); };
    await instance.post("/token/", { username: "test", password: "fixture-only" });
    await instance.post("/auth/logout/", { refresh: "fixture-only" });
    assert.deepEqual(seen, [`https://${host}/api/token/`, `https://${host}/api/auth/logout/`]);
  }
  assert.equal(instance.defaults.xsrfCookieName, "csrftoken");
  assert.equal(instance.defaults.xsrfHeaderName, "X-CSRFToken");
  assert.notEqual(instance.defaults.withCredentials, true);
});

test("Bearer access tokens are attached to API requests", async () => {
  storeTokens({ access: "access-fixture", refresh: "refresh-fixture" });
  instance.defaults.adapter = async (config) => { assert.equal(config.headers.Authorization, "Bearer access-fixture"); return response(config, { ok: true }); };
  assert.equal((await instance.get("/auth/me/")).data.ok, true);
});

test("refresh persists both rotated tokens and retries with the new access token", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let refreshCount = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      assert.equal(JSON.parse(config.data).refresh, "old-refresh");
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    assert.equal(config.headers.Authorization, "Bearer new-access");
    return response(config, { ok: true });
  };
  assert.equal((await instance.get("/auth/me/")).data.ok, true);
  assert.deepEqual(getStoredTokens(), { access: "new-access", refresh: "new-refresh" });
  assert.equal(refreshCount, 1);
});

test("concurrent expired requests share one refresh exchange", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let refreshCount = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    return response(config, { ok: true });
  };
  const results = await Promise.all([instance.get("/students/"), instance.get("/classes/")]);
  assert.equal(refreshCount, 1);
  assert.equal(results.filter((result) => result.data.ok).length, 2);
});

test("DRF token_not_valid 403s refresh while ordinary forbidden responses stay forbidden", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let refreshCount = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") { refreshCount += 1; return response(config, { access: "new-access" }); }
    if (config.url === "/forbidden/") throw denied(config, 403, { detail: "Permission denied." });
    if (config.headers.Authorization === "Bearer old-access") throw denied(config, 403, { code: "token_not_valid" });
    return response(config, { ok: true });
  };
  await instance.get("/auth/me/");
  assert.equal(refreshCount, 1);
  assert.equal(getAuthTokens().refresh, "old-refresh");
  await assert.rejects(instance.get("/forbidden/"), (error) => error.response.status === 403);
  assert.equal(refreshCount, 1);
});

test("session-only logins remain in session storage after token rotation", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" }, false);
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") return response(config, { access: "new-access", refresh: "new-refresh" });
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    return response(config);
  };
  await instance.get("/auth/me/");
  assert.equal(getStoredTokens(), null);
  assert.deepEqual(JSON.parse(sessionStorage.getItem("tokens")), { access: "new-access", refresh: "new-refresh" });
});

test("failed refresh clears both stores and dispatches logout without a retry loop", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  sessionStorage.setItem("tokens", JSON.stringify({ access: "other-access" }));
  localStorage.setItem("auth_user", "fixture");
  let refreshCount = 0;
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") refreshCount += 1;
    throw denied(config);
  };
  await assert.rejects(instance.get("/auth/me/"));
  assert.equal(refreshCount, 1);
  assert.equal(logouts, 1);
  assert.equal(getAuthTokens(), null);
  assert.equal(localStorage.getItem("auth_user"), null);
});

test("malformed saved tokens fall back to session tokens without breaking requests", async () => {
  localStorage.setItem("tokens", "not-json");
  sessionStorage.setItem("tokens", JSON.stringify({ access: "session-access" }));
  instance.defaults.adapter = async (config) => { assert.equal(config.headers.Authorization, "Bearer session-access"); return response(config); };
  await instance.get("/auth/me/");
  clearAuthStorage();
  assert.equal(getAuthTokens(), null);
});

test("public reset requests do not reuse an expired login or trigger token refresh", async () => {
  storeTokens({ access: "expired-access", refresh: "expired-refresh" });
  let requests = 0;
  instance.defaults.adapter = async (config) => {
    requests += 1;
    assert.equal(config.headers.Authorization, undefined);
    assert.equal(config.url, "/auth/reset-password/");
    throw denied(config);
  };
  await assert.rejects(instance.post("/auth/reset-password/", { uid: "fixture", token: "fixture", new_password: "fixture-only" }, { skipAuth: true }));
  assert.equal(requests, 1);
});

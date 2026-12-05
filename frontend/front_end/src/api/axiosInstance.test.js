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
const previousGlobals = Object.fromEntries(["localStorage", "sessionStorage", "window", "navigator"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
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

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("a delayed expired response reuses the access token already refreshed by another request", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  const releaseSlow = deferred();
  let refreshCount = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    if (config.headers.Authorization === "Bearer old-access") {
      if (config.url === "/slow/") await releaseSlow.promise;
      throw denied(config);
    }
    return response(config, { ok: true });
  };
  const slow = instance.get("/slow/");
  await instance.get("/fast/");
  releaseSlow.resolve();
  assert.equal((await slow).data.ok, true);
  assert.equal(refreshCount, 1);
});

test("temporary refresh network errors preserve the session for a later retry", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let offline = true;
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      if (offline) throw new AxiosError("Offline", "ERR_NETWORK", config);
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    return response(config, { ok: true });
  };
  await assert.rejects(instance.get("/auth/me/"), (error) => error.code === "ERR_NETWORK");
  assert.equal(getAuthTokens().refresh, "old-refresh");
  assert.equal(logouts, 0);
  offline = false;
  assert.equal((await instance.get("/auth/me/")).data.ok, true);
  assert.equal(getAuthTokens().refresh, "new-refresh");
});

test("temporary refresh server errors and invalid refresh responses do not clear credentials", async () => {
  for (const failure of ["server", "invalid-response"]) {
    storeTokens({ access: "old-access", refresh: "old-refresh" });
    instance.defaults.adapter = async (config) => {
      if (config.url === "/token/refresh/") {
        if (failure === "server") throw denied(config, 503, { detail: "Temporarily unavailable." });
        return response(config, {});
      }
      throw denied(config);
    };
    await assert.rejects(instance.get("/auth/me/"));
    assert.equal(getAuthTokens().refresh, "old-refresh");
  }
});

test("concurrent rejected refreshes dispatch a single logout", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  const releaseRefresh = deferred();
  const refreshStarted = deferred();
  let refreshCount = 0;
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      refreshStarted.resolve();
      await releaseRefresh.promise;
    }
    throw denied(config);
  };
  const results = Promise.allSettled([instance.get("/students/"), instance.get("/classes/")]);
  await refreshStarted.promise;
  releaseRefresh.resolve();
  assert.equal((await results).filter((result) => result.status === "rejected").length, 2);
  assert.equal(refreshCount, 1);
  assert.equal(logouts, 1);
  assert.equal(getAuthTokens(), null);
});

test("an in-flight refresh cannot restore credentials after logout", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  const refreshStarted = deferred();
  const releaseRefresh = deferred();
  let protectedRequests = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshStarted.resolve();
      await releaseRefresh.promise;
      return response(config, { access: "rotated-access", refresh: "rotated-refresh" });
    }
    protectedRequests += 1;
    throw denied(config);
  };
  const request = instance.get("/students/");
  const rejected = assert.rejects(request, (error) => error.code === "ERR_CANCELED");
  await refreshStarted.promise;
  clearAuthStorage();
  releaseRefresh.resolve();
  await rejected;
  assert.equal(getAuthTokens(), null);
  assert.equal(protectedRequests, 1);
});

test("an older refresh cannot overwrite a newer login", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  const refreshStarted = deferred();
  const releaseRefresh = deferred();
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshStarted.resolve();
      await releaseRefresh.promise;
      return response(config, { access: "old-rotated-access", refresh: "old-rotated-refresh" });
    }
    throw denied(config);
  };
  const rejected = assert.rejects(instance.get("/students/"), (error) => error.code === "ERR_CANCELED");
  await refreshStarted.promise;
  storeTokens({ access: "new-login-access", refresh: "new-login-refresh" }, false);
  releaseRefresh.resolve();
  await rejected;
  assert.deepEqual(getAuthTokens(), { access: "new-login-access", refresh: "new-login-refresh" });
  assert.equal(getStoredTokens(), null);
});

test("an older refresh rejection cannot sign out a newer login", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  const refreshStarted = deferred();
  const releaseRefresh = deferred();
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshStarted.resolve();
      await releaseRefresh.promise;
    }
    throw denied(config);
  };
  const rejected = assert.rejects(instance.get("/students/"));
  await refreshStarted.promise;
  storeTokens({ access: "new-login-access", refresh: "new-login-refresh" });
  releaseRefresh.resolve();
  await rejected;
  assert.equal(getAuthTokens().refresh, "new-login-refresh");
  assert.equal(logouts, 0);
});

test("login and logout never send expired access tokens or start token refresh", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let refreshCount = 0;
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") refreshCount += 1;
    assert.equal(config.headers.Authorization, undefined);
    if (config.url === "/token/") throw denied(config);
    return response(config, {}, 204);
  };
  await assert.rejects(instance.post("/token/", { username: "fixture", password: "wrong-password" }));
  await instance.post("/auth/logout/", { refresh: "old-refresh" });
  assert.equal(refreshCount, 0);
  assert.equal(getAuthTokens().refresh, "old-refresh");
});

test("remembered logins remove stale session-only credentials", () => {
  storeTokens({ access: "session-access", refresh: "session-refresh" }, false);
  storeTokens({ access: "remembered-access", refresh: "remembered-refresh" }, true);
  assert.equal(sessionStorage.getItem("tokens"), null);
  assert.equal(getAuthTokens().refresh, "remembered-refresh");
});

test("empty saved token objects do not hide valid session-only credentials", async () => {
  localStorage.setItem("tokens", "{}");
  sessionStorage.setItem("tokens", JSON.stringify({ access: "session-access", refresh: "session-refresh" }));
  instance.defaults.adapter = async (config) => {
    assert.equal(config.headers.Authorization, "Bearer session-access");
    return response(config);
  };
  await instance.get("/auth/me/");
  assert.equal(getAuthTokens().refresh, "session-refresh");
});

test("a retried request rejected for authentication ends the session without another refresh", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let refreshCount = 0;
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    throw denied(config);
  };
  await assert.rejects(instance.get("/auth/me/"));
  assert.equal(refreshCount, 1);
  assert.equal(logouts, 1);
  assert.equal(getAuthTokens(), null);
});

test("a resource server error after a successful refresh preserves the renewed session", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  instance.defaults.adapter = async (config) => {
    if (config.url === "/token/refresh/") return response(config, { access: "new-access", refresh: "new-refresh" });
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    throw denied(config, 503);
  };
  await assert.rejects(instance.get("/students/"), (error) => error.response.status === 503);
  assert.equal(getAuthTokens().refresh, "new-refresh");
});

test("an access token without a refresh token expires the session once", async () => {
  storeTokens({ access: "old-access" });
  let logouts = 0;
  window.addEventListener("auth:logout", () => { logouts += 1; });
  instance.defaults.adapter = async (config) => { throw denied(config); };
  await assert.rejects(instance.get("/auth/me/"));
  assert.equal(logouts, 1);
  assert.equal(getAuthTokens(), null);
});

test("browser locks coordinate token rotation between remembered sessions in separate clients", async () => {
  storeTokens({ access: "old-access", refresh: "old-refresh" });
  let queue = Promise.resolve();
  let lockCalls = 0;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: {
    request(name, callback) {
      assert.equal(name, "attendance-token-refresh");
      lockCalls += 1;
      const pending = queue.then(callback);
      queue = pending.catch(() => {});
      return pending;
    },
  } } });
  const { default: otherClient } = await import("./axiosInstance.js?other-tab");
  let refreshCount = 0;
  const adapter = async (config) => {
    if (config.url === "/token/refresh/") {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return response(config, { access: "new-access", refresh: "new-refresh" });
    }
    if (config.headers.Authorization === "Bearer old-access") throw denied(config);
    return response(config, { ok: true });
  };
  instance.defaults.adapter = adapter;
  otherClient.defaults.adapter = adapter;
  const results = await Promise.all([instance.get("/students/"), otherClient.get("/classes/")]);
  assert.equal(results.every((result) => result.data.ok), true);
  assert.equal(refreshCount, 1);
  assert.equal(lockCalls, 2);
});

test("requests cannot be replayed under a different account after tokens change in another tab", async () => {
  const jwt = (userId, version) => btoa("{}") + "." + btoa(JSON.stringify({ user_id: userId, version })) + ".fixture";
  storeTokens({ access: jwt(1, 1), refresh: jwt(1, 2) });
  const started = deferred();
  const release = deferred();
  let requests = 0;
  instance.defaults.adapter = async (config) => {
    requests += 1;
    started.resolve();
    await release.promise;
    throw denied(config);
  };
  const rejected = assert.rejects(instance.get("/students/"), (error) => error.code === "ERR_CANCELED");
  await started.promise;
  const other = { access: jwt(2, 1), refresh: jwt(2, 2) };
  localStorage.setItem("tokens", JSON.stringify(other));
  release.resolve();
  await rejected;
  assert.deepEqual(getAuthTokens(), other);
  assert.equal(requests, 1);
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

import axios from "axios";
import { API_BASE_URL } from "./config.js";

const instance = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
  xsrfCookieName: "csrftoken",
  xsrfHeaderName: "X-CSRFToken",
});

let refreshPromise = null;
let refreshEpoch = -1;
let authEpoch = 0;

function readTokens(storageName) {
  try {
    const value = JSON.parse(globalThis[storageName]?.getItem("tokens") || "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return (typeof value.access === "string" && value.access) || (typeof value.refresh === "string" && value.refresh) ? value : null;
  } catch { return null; }
}

export function getStoredTokens() {
  return readTokens("localStorage");
}

export function getAuthTokens() {
  return getStoredTokens() || readTokens("sessionStorage");
}

function notifyTokensChanged() {
  globalThis.window?.dispatchEvent(new Event("auth:tokens"));
}

function persistTokens(tokens, remember) {
  const storage = remember ? localStorage : sessionStorage;
  storage.setItem("tokens", JSON.stringify(tokens));
  (remember ? sessionStorage : localStorage).removeItem("tokens");
  notifyTokensChanged();
}

export function storeTokens(tokens, remember = true) {
  authEpoch += 1;
  persistTokens(tokens, remember);
}

export function clearAuthStorage() {
  authEpoch += 1;
  localStorage.removeItem("tokens");
  localStorage.removeItem("auth_user");
  localStorage.removeItem("username");
  sessionStorage.removeItem("tokens");
  notifyTokensChanged();
}

function tokenUser(tokens) {
  try {
    const encoded = tokens?.access || tokens?.refresh;
    if (typeof encoded !== "string") return null;
    const payload = encoded.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).user_id ?? null;
  } catch { return null; }
}

function expireSession(epoch) {
  if (authEpoch !== epoch) return;
  clearAuthStorage();
  globalThis.window?.dispatchEvent(new Event("auth:logout"));
}

function refreshedTokens(failedTokens, epoch) {
  if (refreshPromise && refreshEpoch === epoch) return refreshPromise;
  refreshEpoch = epoch;
  const refresh = async () => {
    if (authEpoch !== epoch) throw new axios.CanceledError("The sign-in session changed.");
    const current = getAuthTokens();
    if (!current?.refresh) throw new axios.CanceledError("The sign-in session ended.");
    if (current.access && current.access !== failedTokens.access) return current;
    const remember = Boolean(getStoredTokens());
    try {
      const response = await instance.post("/token/refresh/", { refresh: current.refresh }, { skipAuth: true, timeout: 15000 });
      if (authEpoch !== epoch || getAuthTokens()?.refresh !== current.refresh) {
        throw new axios.CanceledError("The sign-in session changed during token refresh.");
      }
      if (typeof response.data?.access !== "string" || !response.data.access) {
        throw new axios.AxiosError("The server returned an invalid token refresh response.", "ERR_BAD_RESPONSE");
      }
      const next = { ...current, access: response.data.access,
        ...(response.data.refresh ? { refresh: response.data.refresh } : {}) };
      persistTokens(next, remember);
      return next;
    } catch (error) {
      if ([401, 403].includes(error.response?.status)) expireSession(epoch);
      throw error;
    }
  };
  // The browser lock also serializes rotation between tabs sharing a remembered login.
  const locks = globalThis.navigator?.locks;
  const pending = (locks?.request ? locks.request("attendance-token-refresh", refresh) : refresh())
    .finally(() => { if (refreshPromise === pending) refreshPromise = null; });
  refreshPromise = pending;
  return pending;
}

instance.interceptors.request.use((config) => {
  if (config.data instanceof FormData) delete config.headers["Content-Type"];
  const publicAuth = /\/(?:token(?:\/refresh)?|auth\/(?:logout|forgot-password|reset-password))\/?$/.test((config.url || "").split("?")[0]);
  config.skipAuth = Boolean(config.skipAuth || publicAuth);
  if (config.skipAuth) {
    delete config.headers.Authorization;
    return config;
  }
  const tokens = getAuthTokens();
  const user = tokenUser(tokens);
  if (config._authEpoch === undefined) {
    config._authEpoch = authEpoch;
    config._authUser = user;
  } else if (config._authEpoch !== authEpoch || (config._authUser !== null && user !== config._authUser)) {
    throw new axios.CanceledError("The sign-in session changed before the request could be retried.");
  }
  if (typeof tokens?.access === "string" && tokens.access) config.headers.Authorization = `Bearer ${tokens.access}`;
  else delete config.headers.Authorization;
  return config;
});

instance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const expired = error.response?.status === 401 ||
      (error.response?.status === 403 && error.response?.data?.code === "token_not_valid");
    if (!original || original.skipAuth || !expired || original._authEpoch !== authEpoch) return Promise.reject(error);
    const tokens = getAuthTokens();
    if (original._retry || !tokens?.refresh) {
      if (tokens?.access && original.headers.Authorization === `Bearer ${tokens.access}`) expireSession(original._authEpoch);
      return Promise.reject(error);
    }
    original._retry = true;
    // A delayed failure may belong to an access token already replaced by another request.
    if (tokens.access && original.headers.Authorization !== `Bearer ${tokens.access}`) return instance(original);
    await refreshedTokens(tokens, original._authEpoch);
    return instance(original);
  },
);

export default instance;

import axios from "axios";
import { API_BASE_URL } from "./config.js";

const instance = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
  xsrfCookieName: "csrftoken",
  xsrfHeaderName: "X-CSRFToken",
});

let refreshPromise = null;

function readTokens(storageName) {
  try {
    const value = JSON.parse(globalThis[storageName]?.getItem("tokens") || "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export function getStoredTokens() {
  return readTokens("localStorage");
}

export function getAuthTokens() {
  return getStoredTokens() || readTokens("sessionStorage");
}

export function storeTokens(tokens, remember = true) {
  const storage = remember ? localStorage : sessionStorage;
  storage.setItem("tokens", JSON.stringify(tokens));
  if (!remember) localStorage.removeItem("tokens");
}

export function clearAuthStorage() {
  localStorage.removeItem("tokens");
  localStorage.removeItem("auth_user");
  localStorage.removeItem("username");
  sessionStorage.removeItem("tokens");
}

instance.interceptors.request.use((config) => {
  if (config.data instanceof FormData) delete config.headers["Content-Type"];
  const tokens = getAuthTokens();
  if (config.skipAuth) delete config.headers.Authorization;
  else if (tokens?.access) config.headers.Authorization = `Bearer ${tokens.access}`;
  return config;
});

instance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const tokens = getAuthTokens();
    const isRefreshRequest = originalRequest?.url?.includes("/token/refresh/");
    // DRF's existing SessionAuthentication-first configuration can return JWT
    // token_not_valid failures as 403. Ordinary permission-denied 403s stay denied.
    const expiredAuthentication = error.response?.status === 401 ||
      (error.response?.status === 403 && error.response?.data?.code === "token_not_valid");
    if (!originalRequest || originalRequest.skipAuth || !expiredAuthentication || originalRequest._retry || !tokens?.refresh || isRefreshRequest) {
      return Promise.reject(error);
    }
    originalRequest._retry = true;
    try {
      refreshPromise = refreshPromise || instance.post("/token/refresh/", { refresh: tokens.refresh }).finally(() => { refreshPromise = null; });
      const response = await refreshPromise;
      const nextTokens = {
        ...tokens,
        access: response.data.access,
        ...(response.data.refresh ? { refresh: response.data.refresh } : {}),
      };
      storeTokens(nextTokens, Boolean(getStoredTokens()));
      originalRequest.headers.Authorization = `Bearer ${nextTokens.access}`;
      return instance(originalRequest);
    } catch (refreshError) {
      clearAuthStorage();
      window.dispatchEvent(new Event("auth:logout"));
      return Promise.reject(refreshError);
    }
  },
);

export default instance;

import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import instance, { clearAuthStorage, getAuthTokens, storeTokens } from "./api/axiosInstance";

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [tokens, setTokens] = useState(getAuthTokens);
  const [permissions, setPermissions] = useState([]);
  const [menus, setMenus] = useState([]);
  const [tenant, setTenant] = useState(null);
  const [profile, setProfile] = useState(null);
  const [initializing, setInitializing] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const hydrationRevision = useRef(0);
  const verifiedUser = useRef(null);

  const resetAuth = useCallback(() => {
    hydrationRevision.current += 1;
    verifiedUser.current = null;
    clearAuthStorage();
    setTokens(null);
    setUser(null);
    setPermissions([]);
    setMenus([]);
    setTenant(null);
    setProfile(null);
    setSessionError("");
    setInitializing(false);
  }, []);

  const hydrate = useCallback(async () => {
    const revision = ++hydrationRevision.current;
    if (!verifiedUser.current) setInitializing(true);
    const savedTokens = getAuthTokens();
    if (!savedTokens) {
      setInitializing(false);
      return null;
    }
    try {
      setTokens(savedTokens);
      setSessionError("");
      const response = await instance.get("/auth/me/");
      if (revision !== hydrationRevision.current || !getAuthTokens()) return null;
      const currentUser = response.data;
      verifiedUser.current = currentUser;
      setTokens(getAuthTokens());
      setUser(currentUser);
      setPermissions(currentUser.permissions || []);
      setMenus(currentUser.menus || []);
      setTenant(currentUser.tenant || null);
      setProfile(currentUser.profile || null);
      localStorage.setItem("auth_user", JSON.stringify(currentUser));
      localStorage.setItem("username", currentUser.username);
      return currentUser;
    } catch (error) {
      if (revision !== hydrationRevision.current || error.code === "ERR_CANCELED") return null;
      if ([401, 403].includes(error.response?.status)) resetAuth();
      else {
        setTokens(getAuthTokens());
        setSessionError("Unable to restore your session right now. Check your connection and try again.");
      }
      return null;
    } finally {
      if (revision === hydrationRevision.current) setInitializing(false);
    }
  }, [resetAuth]);

  const logout = useCallback(async () => {
    const currentTokens = getAuthTokens();
    resetAuth();
    try {
      if (currentTokens?.refresh) {
        await instance.post("/auth/logout/", { refresh: currentTokens.refresh }, { skipAuth: true, timeout: 15000 });
      }
    } catch {
      // Local sign-out is immediate even when the server cannot be reached.
    }
  }, [resetAuth]);

  useEffect(() => {
    hydrate();
    const onTokens = () => setTokens(getAuthTokens());
    const onStorage = (event) => {
      if (event.key !== "tokens" && event.key !== null) return;
      if (event.key === null || event.newValue === null || !getAuthTokens()) resetAuth();
      else hydrate();
    };
    window.addEventListener("auth:logout", resetAuth);
    window.addEventListener("auth:tokens", onTokens);
    window.addEventListener("online", hydrate);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("auth:logout", resetAuth);
      window.removeEventListener("auth:tokens", onTokens);
      window.removeEventListener("online", hydrate);
      window.removeEventListener("storage", onStorage);
    };
  }, [hydrate, resetAuth]);

  const login = useCallback(async (nextTokens, remember = true) => {
    storeTokens(nextTokens, remember);
    setTokens(nextTokens);
    return hydrate();
  }, [hydrate]);

  const can = useCallback((permission) => permissions.includes(permission), [permissions]);

  const value = useMemo(
    () => ({ user, tokens, permissions, menus, tenant, profile, initializing, sessionError, hydrate, login, logout, can }),
    [can, hydrate, initializing, login, logout, menus, permissions, profile, sessionError, tenant, tokens, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

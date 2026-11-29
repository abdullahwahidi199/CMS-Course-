import { useCallback, useContext, useEffect, useRef, useState } from "react";
import instance from "../../api/axiosInstance";
import { AuthContext } from "../../AuthProvider";
import { formatApiError } from "../../utils/apiErrors";
import { normalizeRows } from "./academicUtils";

export function academicError(error, fallback = "Something went wrong. Please try again.") {
  return formatApiError(error?.response?.data || error?.message || fallback, fallback);
}

export function useAcademicList(url) {
  const { user, tenant } = useContext(AuthContext);
  const scope = `${tenant?.id || user?.tenant?.id || ""}:${user?.id || user?.username || ""}`;
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const controller = useRef(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const reload = useCallback(async () => {
    controller.current?.abort();
    const request = ++sequence.current;
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    setError("");
    try {
      let next = url;
      const rows = [];
      const visited = new Set();
      while (next) {
        if (visited.has(next)) throw new Error("The full list could not be loaded. Please try again.");
        visited.add(next);
        const response = await instance.get(next, { signal: abort.signal });
        rows.push(...normalizeRows(response.data));
        next = Array.isArray(response.data) ? null : response.data?.next;
      }
      if (mounted.current && request === sequence.current && !abort.signal.aborted) setItems(rows);
      return rows;
    } catch (failure) {
      if (mounted.current && request === sequence.current && !abort.signal.aborted) setError(academicError(failure, "Unable to load this list. Please try again."));
      return null;
    } finally {
      if (mounted.current && request === sequence.current && !abort.signal.aborted) setLoading(false);
    }
  }, [url]);
  useEffect(() => {
    mounted.current = true;
    setItems([]);
    reload();
    return () => { mounted.current = false; controller.current?.abort(); };
  }, [reload, scope]);
  return { items, setItems, loading, error, reload };
}

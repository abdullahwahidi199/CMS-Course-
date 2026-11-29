import { createContext, useCallback, useContext, useState } from "react";

export const ToastContext = createContext(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within ToastProvider.");
  return context;
}

// Keeps existing page state available while sending each new result to the toast stack.
export function useToastState(initialValue = "", type = "success") {
  const [value, setValue] = useState(initialValue);
  const { notify } = useToast();
  const update = useCallback((nextValue) => {
    setValue(nextValue);
    if (nextValue) notify(nextValue, type);
  }, [notify, type]);
  return [value, update];
}


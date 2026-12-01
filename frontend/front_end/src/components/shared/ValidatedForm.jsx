import { useEffect, useId, useRef, useState } from "react";
import { getApiErrorMessages } from "../../utils/apiErrors";
import { sameFieldErrors, validateFields } from "../../utils/formValidation";
import "./form-validation.css";

export default function ValidatedForm({
  children, onSubmit, onBlurCapture, onChangeCapture, onReset,
  error, className = "", ref: forwardedRef, ...props
}) {
  const formRef = useRef(null);
  const summaryRef = useRef(null);
  const touched = useRef(new Set());
  const submitting = useRef(false);
  const [errors, setErrors] = useState([]);
  const [requestError, setRequestError] = useState("");
  const summaryId = useId();

  const refresh = (form) => {
    const next = validateFields(form, touched.current);
    setErrors((previous) => sameFieldErrors(previous, next) ? previous : next);
  };

  // Controlled inputs, date pickers and conditional fields can change without a DOM change event.
  useEffect(() => {
    if (formRef.current && touched.current.size) {
      const next = validateFields(formRef.current, touched.current);
      setErrors((previous) => sameFieldErrors(previous, next) ? previous : next);
    }
  }, [children]);

  useEffect(() => {
    const decorated = errors.map(({ element }, index) => {
      const previousInvalid = element.getAttribute("aria-invalid");
      const descriptionId = summaryId + "-" + index;
      element.setAttribute("aria-invalid", "true");
      const descriptions = new Set((element.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
      descriptions.add(descriptionId);
      element.setAttribute("aria-describedby", [...descriptions].join(" "));
      return { element, previousInvalid, descriptionId };
    });
    return () => decorated.forEach(({ element, previousInvalid, descriptionId }) => {
      if (previousInvalid === null) element.removeAttribute("aria-invalid");
      else element.setAttribute("aria-invalid", previousInvalid);
      const descriptions = (element.getAttribute("aria-describedby") || "").split(/\s+/).filter((id) => id && id !== descriptionId);
      if (descriptions.length) element.setAttribute("aria-describedby", descriptions.join(" "));
      else element.removeAttribute("aria-describedby");
    });
  }, [errors, summaryId]);

  const submit = async (event) => {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    touched.current = new Set(Array.from(form.elements));
    const next = validateFields(form);
    setErrors(next);
    setRequestError("");
    if (next.length) {
      next[0].element.focus();
      summaryRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      return;
    }
    submitting.current = true;
    try {
      await onSubmit?.(event);
    } catch (reason) {
      setRequestError(reason);
    } finally {
      submitting.current = false;
      touched.current.clear();
      setErrors([]);
    }
  };

  const serverMessages = getApiErrorMessages(error || requestError);
  return (
    <form
      {...props}
      ref={(element) => {
        formRef.current = element;
        if (typeof forwardedRef === "function") forwardedRef(element);
        else if (forwardedRef) forwardedRef.current = element;
      }}
      className={"validated-form " + className}
      noValidate
      onSubmit={submit}
      onBlurCapture={(event) => {
        if (event.target.form === event.currentTarget) {
          touched.current.add(event.target);
          refresh(event.currentTarget);
        }
        onBlurCapture?.(event);
      }}
      onChangeCapture={(event) => {
        if (touched.current.size) refresh(event.currentTarget);
        setRequestError("");
        onChangeCapture?.(event);
      }}
      onReset={(event) => {
        touched.current.clear();
        setErrors([]);
        setRequestError("");
        onReset?.(event);
      }}
    >
      {children}
      <div ref={summaryRef} id={summaryId} className="form-validation-feedback" aria-live="polite" aria-atomic="true">
        {(errors.length > 0 || serverMessages.length > 0) && (
          <div className="form-validation-errors" role="alert">
            <ul>
              {errors.map(({ element, message }, index) => (
                <li id={summaryId + "-" + index} key={index}>
                  <button type="button" onClick={() => element.focus()}>{message}</button>
                </li>
              ))}
              {serverMessages.map((message, index) => <li key={"server-" + index}>{message}</li>)}
            </ul>
          </div>
        )}
      </div>
    </form>
  );
}

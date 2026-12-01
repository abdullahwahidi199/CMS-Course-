function cleanLabel(value) {
  return String(value || "").replace(/\s+/g, " ").replace(/[+*]\s*$/, "").trim();
}

export function fieldLabel(field) {
  const explicit = field.getAttribute("data-label") || field.getAttribute("aria-label");
  if (explicit) return cleanLabel(explicit);
  const label = field.labels?.[0] || field.closest?.("label") || (
    field.previousElementSibling?.tagName === "LABEL" ? field.previousElementSibling : null
  );
  if (label) {
    const heading = label.querySelector("span");
    const text = heading?.textContent || Array.from(label.childNodes || [])
      .filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" ");
    if (cleanLabel(text)) return cleanLabel(text);
  }
  return cleanLabel(field.name?.replaceAll("_", " ") || field.getAttribute("placeholder") || "This field");
}

export function fieldError(field) {
  if (!field.willValidate || field.disabled || field.matches?.(":disabled")) return "";
  const label = fieldLabel(field);
  const value = String(field.value || "");
  const validity = field.validity || {};
  const custom = field.getAttribute("data-validation-error");
  if (custom) return label + ": " + custom;
  if (validity.badInput) return label + ": Enter a valid " + (field.type === "number" ? "number." : "value.");
  if (validity.valueMissing || (field.required && !value.trim() && !["checkbox", "radio", "file"].includes(field.type))) {
    return label + (field.type === "checkbox" ? ": Please check this option." : " is required.");
  }
  if (!value) return "";
  if (validity.typeMismatch) return label + (field.type === "email" ? ": Enter a valid email address." : ": Enter a valid URL.");
  if (field.minLength > 0 && value.length < field.minLength) return label + ": Use at least " + field.minLength + " characters.";
  if (field.maxLength >= 0 && value.length > field.maxLength) return label + ": Use no more than " + field.maxLength + " characters.";
  if (validity.rangeUnderflow) return label + ": Enter a value of " + field.min + " or more.";
  if (validity.rangeOverflow) return label + ": Enter a value of " + field.max + " or less.";
  if (validity.stepMismatch) return label + ": Enter a value in increments of " + (field.step || "1") + ".";
  if (validity.patternMismatch) return label + ": " + (field.getAttribute("title") || "Enter a value in the required format.");
  if (validity.customError) return label + ": " + field.validationMessage;
  return "";
}

export function validateFields(form, touched) {
  return Array.from(form.elements)
    .filter((field) => !touched || touched.has(field))
    .map((element) => ({ element, message: fieldError(element) }))
    .filter(({ message }) => message);
}

export function sameFieldErrors(previous, next) {
  return previous.length === next.length && previous.every((error, index) =>
    error.element === next[index].element && error.message === next[index].message);
}

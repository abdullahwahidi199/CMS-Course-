import { useEffect, useMemo, useState } from "react";
import {
  Camera,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Save,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import ValidatedForm from "../shared/ValidatedForm";
import StaffAvatar from "./StaffAvatar";
import { mediaUrl } from "../../utils/mediaUrl";

function Field({ label, hint, children }) {
  return (
    <label className="staff-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export default function StaffForm({
  record,
  roles,
  rolesError,
  rolesLoading,
  onRetryRoles,
  can,
  onClose,
  onSave,
}) {
  const linked = Boolean(record?.user);
  const originalActive = linked
    ? record.user_is_active && !record.user_is_deactivated
    : true;
  const [form, setForm] = useState(() => ({
    name: record?.name || "",
    role: record?.role || "",
    phone_number: record?.phone_number || "",
    email: record?.email || "",
    photo: record?.photo || null,
    username: record?.username || "",
    password: "",
    confirm_password: "",
    account_role: String(record?.account_role || ""),
    account_is_active: originalActive,
    create_account: linked || can("users.create"),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const update = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));
  const preview = useMemo(
    () =>
      form.photo instanceof File
        ? URL.createObjectURL(form.photo)
        : mediaUrl(form.photo),
    [form.photo],
  );
  useEffect(
    () => () => {
      if (form.photo instanceof File) URL.revokeObjectURL(preview);
    },
    [form.photo, preview],
  );

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const payload = new FormData();
    for (const key of ["name", "role", "phone_number", "email"])
      payload.append(key, form[key].trim());
    if (form.photo instanceof File) payload.append("photo", form.photo);
    if (form.create_account) {
      if (!linked || form.username.trim() !== record.username)
        payload.append("username", form.username.trim());
      if (form.password) payload.append("password", form.password);
      if (!linked || form.account_role !== String(record.account_role))
        payload.append("account_role", form.account_role);
      if (!linked || form.account_is_active !== originalActive)
        payload.append("account_is_active", String(form.account_is_active));
    }
    try {
      await onSave(payload);
    } catch (reason) {
      setError(reason);
    } finally {
      setSaving(false);
    }
  };
  const passwordAllowed = linked
    ? can("users.reset_password")
    : can("users.create");
  const roleAllowed = linked ? can("users.assign_role") : can("users.create");
  const missingCurrentRole =
    linked &&
    form.account_role === String(record.account_role) &&
    !roles.some((role) => String(role.id) === form.account_role);

  return (
    <section className="staff-editor" aria-labelledby="staff-form-title">
      <div className="staff-editor-heading">
        <div>
          <span className="staff-eyebrow">PROFILE & ACCESS</span>
          <h2 id="staff-form-title">
            {record ? "Edit staff member" : "Add a staff member"}
          </h2>
          <p>Personal details and login access, saved together.</p>
        </div>
        <button
          type="button"
          className="staff-icon-button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close staff form"
        >
          <X size={19} />
        </button>
      </div>
      <ValidatedForm onSubmit={save} error={error}>
        <fieldset disabled={saving} className="staff-form-fieldset">
          <div className="staff-form-grid">
            <section
              className="staff-form-section"
              aria-labelledby="staff-details-heading"
            >
              <div className="staff-section-heading">
                <span>
                  <UserRound size={18} />
                </span>
                <div>
                  <h3 id="staff-details-heading">Staff details</h3>
                  <p>How your team knows and contacts this person.</p>
                </div>
              </div>
              <div className="staff-photo-field">
                <StaffAvatar name={form.name} photo={preview} large />
                <div>
                  <label className="staff-button staff-photo-button">
                    <Camera size={15} />
                    {form.photo ? "Change photo" : "Upload photo"}
                    <input
                      type="file"
                      name="photo"
                      aria-label="Staff photo"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(event) =>
                        update("photo", event.target.files?.[0] || form.photo)
                      }
                    />
                  </label>
                  <p>JPG, PNG, WebP or GIF. Optional.</p>
                </div>
              </div>
              <div className="staff-fields-grid">
                <Field label="Full name">
                  <input
                    name="name"
                    required
                    maxLength={100}
                    autoComplete="name"
                    value={form.name}
                    onChange={(event) => update("name", event.target.value)}
                    placeholder="e.g. Ahmad khan"
                  />
                </Field>
                <Field label="Job title">
                  <input
                    name="role"
                    required
                    maxLength={60}
                    value={form.role}
                    onChange={(event) => update("role", event.target.value)}
                    placeholder="e.g. Receptionist"
                  />
                </Field>
                <Field label="Phone number">
                  <input
                    name="phone_number"
                    required
                    type="tel"
                    maxLength={20}
                    autoComplete="tel"
                    value={form.phone_number}
                    onChange={(event) =>
                      update("phone_number", event.target.value)
                    }
                    placeholder="e.g. 0700 123 456"
                  />
                </Field>
                <Field label="Email address" hint="Optional">
                  <input
                    name="email"
                    type="email"
                    maxLength={50}
                    autoComplete="email"
                    value={form.email}
                    onChange={(event) => update("email", event.target.value)}
                    placeholder="name@example.com"
                  />
                </Field>
              </div>
            </section>
            <section
              className="staff-form-section staff-account-section"
              aria-labelledby="staff-account-heading"
            >
              <div className="staff-section-heading">
                <span>
                  <KeyRound size={18} />
                </span>
                <div>
                  <h3 id="staff-account-heading">Login account</h3>
                  <p>
                    {linked
                      ? "Manage this person's sign-in details."
                      : "Give this person access to your workspace."}
                  </p>
                </div>
                {linked && (
                  <span className="staff-linked-mark">
                    <Check size={13} />
                    Linked
                  </span>
                )}
              </div>
              {!linked && (
                <label className="staff-account-toggle">
                  <input
                    type="checkbox"
                    checked={form.create_account}
                    disabled={!can("users.create")}
                    onChange={(event) =>
                      update("create_account", event.target.checked)
                    }
                  />
                  <span>
                    <strong>Create a login account</strong>
                    <small>
                      {can("users.create")
                        ? "Save the account with this staff profile."
                        : "Your access allows staff profiles only."}
                    </small>
                  </span>
                </label>
              )}
              {form.create_account ? (
                <div className="staff-account-fields">
                  <Field label="Username">
                    <input
                      name="username"
                      required
                      maxLength={150}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={linked && !can("users.update")}
                      value={form.username}
                      onChange={(event) =>
                        update("username", event.target.value)
                      }
                      placeholder="e.g. ahmad.khan"
                    />
                  </Field>
                  <Field
                    label="Access role"
                    hint="Controls which pages and actions this person can use."
                  >
                    <select
                      name="account_role"
                      required
                      disabled={!roleAllowed || rolesLoading}
                      value={form.account_role}
                      onChange={(event) =>
                        update("account_role", event.target.value)
                      }
                    >
                      <option value="">
                        {rolesLoading
                          ? "Loading roles..."
                          : "Select an access role"}
                      </option>
                      {missingCurrentRole && (
                        <option value={record.account_role}>
                          {record.account_role_name || "Current role"}
                        </option>
                      )}
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {rolesError && (
                    <div className="staff-inline-error" role="alert">
                      <p>{rolesError}</p>
                      <button type="button" onClick={onRetryRoles}>
                        Try loading roles again
                      </button>
                    </div>
                  )}
                  <Field
                    label={linked ? "New password" : "Password"}
                    hint={
                      linked
                        ? "Leave blank to keep the current password."
                        : "Use at least 6 characters."
                    }
                  >
                    <div className="staff-password">
                      <input
                        name="password"
                        required={!linked}
                        disabled={!passwordAllowed}
                        type={showPassword ? "text" : "password"}
                        minLength={6}
                        autoComplete="new-password"
                        value={form.password}
                        onChange={(event) =>
                          update("password", event.target.value)
                        }
                        placeholder={
                          linked
                            ? "Enter a new password to change it"
                            : "Choose a password"
                        }
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={
                          showPassword ? "Hide passwords" : "Show passwords"
                        }
                      >
                        {showPassword ? (
                          <EyeOff size={16} />
                        ) : (
                          <Eye size={16} />
                        )}
                      </button>
                    </div>
                  </Field>
                  {(!linked || form.password) && (
                    <Field label="Confirm password">
                      <input
                        name="confirm_password"
                        required={!linked || Boolean(form.password)}
                        disabled={!passwordAllowed}
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        data-validation-error={
                          form.password !== form.confirm_password
                            ? "Passwords do not match."
                            : undefined
                        }
                        value={form.confirm_password}
                        onChange={(event) =>
                          update("confirm_password", event.target.value)
                        }
                        placeholder="Enter the password again"
                      />
                    </Field>
                  )}
                  <Field label="Account status">
                    <select
                      name="account_is_active"
                      value={String(form.account_is_active)}
                      disabled={
                        linked &&
                        !can(
                          originalActive
                            ? "users.deactivate"
                            : "users.activate",
                        )
                      }
                      onChange={(event) =>
                        update(
                          "account_is_active",
                          event.target.value === "true",
                        )
                      }
                    >
                      <option value="true">Active (can sign in)</option>
                      <option value="false">Inactive (sign-in disabled)</option>
                    </select>
                  </Field>
                </div>
              ) : (
                <div className="staff-no-login">
                  <ShieldCheck size={21} />
                  <p>
                    This person will be added to your directory without a login.
                    You can add one here later.
                  </p>
                </div>
              )}
            </section>
          </div>
          <div className="staff-form-footer">
            <span>
              <ShieldCheck size={15} />
              {linked
                ? "Your existing account stays linked to this profile."
                : "One form. One staff profile."}
            </span>
            <div>
              <button type="button" className="staff-button" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="staff-button is-primary"
                disabled={
                  saving ||
                  (form.create_account &&
                    !linked &&
                    (rolesLoading || Boolean(rolesError)))
                }
              >
                {saving ? (
                  <LoaderCircle size={16} className="staff-spin" />
                ) : (
                  <Save size={16} />
                )}
                {saving
                  ? "Saving..."
                  : record
                    ? "Save changes"
                    : "Create staff member"}
              </button>
            </div>
          </div>
        </fieldset>
      </ValidatedForm>
    </section>
  );
}

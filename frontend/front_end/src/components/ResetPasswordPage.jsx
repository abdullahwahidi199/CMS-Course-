import ValidatedForm from "./shared/ValidatedForm";
import { useState } from "react";
import BrandLogo from "./shared/BrandLogo";
import { Link, useLocation } from "react-router-dom";
import instance from "../api/axiosInstance";
import { formatApiError } from "../utils/apiErrors";

export default function ResetPasswordPage() {
  const location = useLocation();
  const [credentials] = useState(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    return { uid: params.get("uid") || "", token: params.get("token") || "" };
  });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const validLink = Boolean(credentials.uid && credentials.token);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (password !== confirmation) { setError("Passwords must match."); return; }
    setBusy(true); setError("");
    try {
      await instance.post("/auth/reset-password/", { ...credentials, new_password: password }, { skipAuth: true });
      setPassword(""); setConfirmation(""); setComplete(true);
    } catch (reason) { setError(formatApiError(reason, "Could not reset your password.")); }
    finally { setBusy(false); }
  };

  return <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
    <section aria-labelledby="reset-password-title" className="w-full max-w-md rounded-xl bg-white p-6 shadow-sm">
      <BrandLogo width={176} className="mb-6" />
      <h1 id="reset-password-title" className="text-xl font-semibold text-slate-900">Reset password</h1>
      {complete ? <p role="status" className="mt-4 text-sm text-emerald-700">Password updated. Sign in with your new password.</p>
        : !validLink ? <p role="alert" className="mt-4 text-sm text-red-700">This reset link is incomplete. Request a new link from your administrator.</p>
        : <ValidatedForm error={error} onSubmit={submit} className="mt-5 space-y-4">
          <p className="text-sm text-slate-500">Choose a new password for your account.</p>

          <label className="block text-sm font-medium">New password<input required minLength={6} type="password" autoComplete="new-password" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
          <label className="block text-sm font-medium">Confirm password<input required minLength={6} type="password" autoComplete="new-password" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" data-validation-error={confirmation && confirmation !== password ? "Passwords must match." : ""} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} disabled={busy} /></label>
          <button disabled={busy} className="w-full rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Updating..." : "Reset password"}</button>
        </ValidatedForm>}
      <Link to="/" className="mt-5 inline-block text-sm font-medium text-cyan-700">Back to sign in</Link>
    </section>
  </main>;
}

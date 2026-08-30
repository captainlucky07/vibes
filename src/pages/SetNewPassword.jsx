import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { resetPassword, requestPasswordReset, onAuthStateChange, establishRecoverySession } from "@/services/auth";
import { activeBackends } from "@/services";
import { safeReturnTo } from "@/lib/authReturnTo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShieldCheck, Lock, Loader2, CheckCircle2, Mail } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

/**
 * Phase 1 Step 5 — "Set your new password" cutover screen.
 *
 * Existing Base44 users are recreated in Supabase Auth WITHOUT a usable
 * password (their Base44 hash cannot move). Each user gets a recovery link that
 * lands here; they set a new password and drop into the normal app.
 *
 * Only active when the Supabase auth backend is enabled. With VITE_BACKEND_auth
 * unset the app is on Base44 and this route just points people back to /login.
 * Never asks for the old password. Never logs a password. Uses services/auth
 * only — no direct Supabase import.
 */
const SUPABASE_AUTH = activeBackends().auth === "supabase";

export default function SetNewPassword() {
  const [params] = useSearchParams();
  const recoveryToken = params.get("token_hash") || params.get("token") || null;

  const [recoveryReady, setRecoveryReady] = useState(false);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState("idle"); // idle | saving | done
  const [error, setError] = useState("");
  const [resendEmail, setResendEmail] = useState("");
  const [resent, setResent] = useState(false);

  // The recovery link puts tokens in the URL; the auth client consumes them and
  // emits PASSWORD_RECOVERY / SIGNED_IN once the recovery session is live.
  useEffect(() => {
    if (!SUPABASE_AUTH) { setChecking(false); return undefined; }
    let alive = true;
    // Consume the recovery link's tokens (implicit #access_token or ?token_hash)
    // and scrub them from the URL. Idempotent — safe if already established.
    establishRecoverySession()
      .then((s) => { if (alive) { setRecoveryReady(Boolean(s)); setChecking(false); } })
      .catch(() => { if (alive) setChecking(false); });
    // React too if the session lands slightly later.
    const unsub = onAuthStateChange((event, session) => {
      if ((event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") && session) setRecoveryReady(true);
    });
    return () => { alive = false; unsub(); };
  }, []);

  if (!SUPABASE_AUTH) {
    return (
      <AuthLayout
        icon={ShieldCheck}
        title="Nothing to do here"
        subtitle="Password setup for the new sign-in system isn't active yet."
        footer={<Link to="/login" className="text-primary font-medium hover:underline">Back to log in</Link>}
      >
        <p className="text-sm text-muted-foreground text-center">
          Your account still uses the current sign-in. If you were sent here by a
          migration email, please try again later or contact support.
        </p>
      </AuthLayout>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setStatus("saving");
    try {
      // resetToken 'recovery' → the impl uses the already-established recovery
      // session; a real token_hash is verified first. No old password involved.
      await resetPassword({ resetToken: recoveryToken || "recovery", newPassword: password });
      setStatus("done");
      setTimeout(() => { window.location.href = safeReturnTo(); }, 1200);
    } catch (err) {
      setStatus("idle");
      setError(err?.message || "Could not set your password. Your link may have expired.");
    }
  };

  const resend = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await requestPasswordReset(resendEmail.trim(), { redirectPath: "/set-new-password" });
      setResent(true);
    } catch (err) {
      setError(err?.message || "Could not send the link. Check the email address.");
    }
  };

  if (status === "done") {
    return (
      <AuthLayout icon={CheckCircle2} title="Password set" subtitle="Taking you into VIBES…">
        <div className="flex justify-center py-4"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
      </AuthLayout>
    );
  }

  if (checking) {
    return (
      <AuthLayout icon={ShieldCheck} title="Set your new password" subtitle="Checking your link…">
        <div className="flex justify-center py-4"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={ShieldCheck}
      title="Set your new password"
      subtitle="We've upgraded our sign-in system"
      footer={<Link to="/login" className="text-primary font-medium hover:underline">Back to log in</Link>}
    >
      <div className="mb-5 p-3 rounded-lg bg-secondary/60 border border-border text-[13px] text-muted-foreground">
        Your VIBES account has moved to a new, more secure sign-in system. Your
        old password no longer works — choose a new one below. Everything else
        about your account stays the same.
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">{error}</div>
      )}

      {recoveryReady ? (
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-password">New password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <Input id="new-password" type="password" autoComplete="new-password" autoFocus
                placeholder="At least 8 characters" value={password}
                onChange={(e) => setPassword(e.target.value)} className="pl-10 h-12" required />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirm new password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <Input id="confirm-password" type="password" autoComplete="new-password"
                placeholder="••••••••" value={confirm}
                onChange={(e) => setConfirm(e.target.value)} className="pl-10 h-12" required />
            </div>
          </div>
          <Button type="submit" className="w-full h-12 font-medium" disabled={status === "saving"}>
            {status === "saving"
              ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Setting password…</>)
              : "Set password & continue"}
          </Button>
        </form>
      ) : resent ? (
        <p className="text-sm text-muted-foreground text-center">
          If that email has a VIBES account, a fresh link is on its way. It opens this page with a valid session.
        </p>
      ) : (
        <form onSubmit={resend} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This link is missing or has expired. Enter your email and we'll send a new one.
          </p>
          <div className="space-y-2">
            <Label htmlFor="resend-email">Email</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <Input id="resend-email" type="email" autoComplete="email" placeholder="you@example.com"
                value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} className="pl-10 h-12" required />
            </div>
          </div>
          <Button type="submit" className="w-full h-12 font-medium">Send me a new link</Button>
        </form>
      )}
    </AuthLayout>
  );
}

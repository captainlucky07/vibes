import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { register as registerUser, verifyOtp, setToken, resendOtp, loginWithProvider } from "@/services/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserPlus, Mail, Lock, Loader2, ArrowLeft, ArrowRight } from "lucide-react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import AuthLayout from "@/components/AuthLayout";
import GoogleIcon from "@/components/GoogleIcon";
import { toast } from "@/components/ui/use-toast";
import { safeReturnTo } from "@/lib/authReturnTo";
import { updateMyProfile } from "@/api/profile";
import AccountTypeSelect from "@/components/auth/AccountTypeSelect";
import ProfileFields from "@/components/auth/ProfileFields";
import { ACCOUNT_TYPES } from "@/lib/roles";

export default function Register() {
  const nav = useNavigate();
  const [step, setStep] = useState("type"); // type | creds | profile | otp
  const [accountType, setAccountType] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [form, setForm] = useState({ music_tastes: [] });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [otp, setOtp] = useState("");

  const typeMeta = ACCOUNT_TYPES.find(t => t.key === accountType);

  const toCreds = () => { if (!accountType) return setError("Choose an account type"); setError(""); setStep("creds"); };
  const toProfile = () => {
    setError("");
    if (!email || !password) return setError("Enter your email and password");
    if (password.length < 6) return setError("Password must be at least 6 characters");
    if (password !== confirm) return setError("Passwords do not match");
    setStep("profile");
  };

  const submit = async () => {
    setError("");
    setLoading(true);
    try {
      await registerUser({ email, password });
      setStep("otp");
    } catch (err) {
      setError(err.message || "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  const verify = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await verifyOtp({ email, otpCode: otp });
      if (res?.access_token) setToken(res.access_token);
      // `primary_role` is a UI hint for which dashboard to open. It does NOT
      // grant capability — real access is derived from owned records
      // (see functions/updateMyProfile.js + useActivatedRoles). Platform role
      // fields are never written from the client.
      await updateMyProfile({
        primary_role: typeMeta.key,
        display_name: form.display_name || form.full_name || form.stage_name || form.business_name || "",
        username: form.username || "",
        phone: form.phone || form.contact_phone || "",
        date_of_birth: form.date_of_birth || undefined,
        city: form.city || "",
        bio: form.bio || "",
        music_tastes: form.music_tastes || [],
      });
      window.location.href = typeMeta?.route || safeReturnTo();
    } catch (err) {
      setError(err.message || "Invalid verification code");
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    try { await resendOtp(email); toast({ title: "Code sent" }); } catch (e) { setError(e.message); }
  };
  const google = () => loginWithProvider("google", safeReturnTo());

  if (step === "otp") {
    return (
      <AuthLayout icon={Mail} title="Verify your email" subtitle={`We sent a code to ${email}`}>
        {error && <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">{error}</div>}
        <div className="flex justify-center mb-6">
          <InputOTP maxLength={6} value={otp} onChange={setOtp} autoFocus>
            <InputOTPGroup>
              {[0,1,2,3,4,5].map(i => <InputOTPSlot key={i} index={i} />)}
            </InputOTPGroup>
          </InputOTP>
        </div>
        <Button className="w-full h-12 font-medium" onClick={verify} disabled={loading || otp.length < 6}>
          {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Verifying…</> : "Verify & continue"}
        </Button>
        <p className="text-center text-sm text-muted-foreground mt-4">Didn't get it? <button onClick={resend} className="text-primary font-medium hover:underline">Resend</button></p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout icon={UserPlus} title={step === "type" ? "Join VIBES" : "Create your account"} subtitle={step === "type" ? "What are you joining as?" : "Set up your sign-in details"}
      footer={<>Already have an account? <Link to={"/login" + (safeReturnTo() !== "/" ? "?returnTo=" + encodeURIComponent(safeReturnTo()) : "")} className="text-primary font-medium hover:underline">Log in</Link></>}>
      {error && <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">{error}</div>}

      {step === "type" && (
        <>
          <AccountTypeSelect value={accountType} onChange={setAccountType} />
          <Button className="w-full h-12 font-medium mt-5" onClick={toCreds} disabled={!accountType}>
            Continue <ArrowRight className="w-4 h-4 ml-1" />
          </Button>
        </>
      )}

      {step === "creds" && (
        <>
          <Button variant="outline" className="w-full h-12 text-sm font-medium mb-5" onClick={google}>
            <GoogleIcon className="w-5 h-5 mr-2" />Continue with Google
          </Button>
          <div className="relative mb-5"><div className="absolute inset-0 flex items-center"><div className="w-full border-t border-border" /></div><div className="relative flex justify-center text-xs uppercase"><span className="bg-card px-3 text-muted-foreground">or</span></div></div>
          <div className="space-y-4">
            <div className="space-y-2"><Label>Email</Label><div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input type="email" autoFocus placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} className="pl-10 h-12" required /></div></div>
            <div className="space-y-2"><Label>Password</Label><div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input type="password" placeholder="••••••••" value={password} onChange={e => setPassword(e.target.value)} className="pl-10 h-12" required /></div></div>
            <div className="space-y-2"><Label>Confirm password</Label><div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input type="password" placeholder="••••••••" value={confirm} onChange={e => setConfirm(e.target.value)} className="pl-10 h-12" required /></div></div>
          </div>
          <div className="flex gap-2 mt-5">
            <Button variant="outline" className="h-12 px-4" onClick={() => setStep("type")}><ArrowLeft className="w-4 h-4" /></Button>
            <Button className="flex-1 h-12 font-medium" onClick={toProfile}>Continue</Button>
          </div>
        </>
      )}

      {step === "profile" && (
        <>
          <p className="text-xs text-muted-foreground mb-4 capitalize">{typeMeta?.label} profile details</p>
          <ProfileFields type={accountType} data={form} setData={setForm} />
          <div className="flex gap-2 mt-5">
            <Button variant="outline" className="h-12 px-4" onClick={() => setStep("creds")}><ArrowLeft className="w-4 h-4" /></Button>
            <Button className="flex-1 h-12 font-medium" onClick={submit} disabled={loading}>
              {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating…</> : "Create account"}
            </Button>
          </div>
        </>
      )}
    </AuthLayout>
  );
}

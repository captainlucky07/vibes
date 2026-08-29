import { LogIn } from 'lucide-react';

export default function UserNotRegisteredError() {
  return (
    <div className="min-h-screen flex items-center justify-center px-6 bg-background text-foreground">
      <div className="max-w-sm w-full text-center space-y-5 animate-fade-in">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary/15">
          <LogIn className="w-6 h-6 text-primary" aria-hidden="true" />
        </div>
        <h1 className="font-display font-bold text-xl">Access restricted</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Your account isn&apos;t able to access VIBES right now. If you believe this is a
          mistake, sign out and sign back in with the correct account, or contact support.
        </p>
        <button
          onClick={() => { window.location.href = '/login'; }}
          className="w-full py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold"
        >
          Back to sign in
        </button>
      </div>
    </div>
  );
}

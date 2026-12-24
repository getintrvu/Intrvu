import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Loader2, Mail } from 'lucide-react';
import { useAuth } from './AuthProvider';
import Logo from '../components/Logo';
import { TERMS_URL, missingConfig } from '../lib/config';
import { OTP_LENGTH, OTP_RESEND_COOLDOWN_SECONDS, normalizeEmail, sanitizeOtp } from '../lib/supabase';

const PENDING_OTP_KEY = 'intrvufit_pending_otp';

interface PendingOtp {
  email: string;
  sentAt: number;
}

function readPendingOtp(): PendingOtp | null {
  try {
    const raw = sessionStorage.getItem(PENDING_OTP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingOtp>;
    if (typeof parsed.email === 'string' && typeof parsed.sentAt === 'number') {
      // Drop stale state older than 1 hour so returning users start cleanly on the email step.
      if (Date.now() - parsed.sentAt < 3_600_000) {
        return { email: parsed.email, sentAt: parsed.sentAt };
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return null;
}

function savePendingOtp(pending: PendingOtp | null): void {
  try {
    if (pending) sessionStorage.setItem(PENDING_OTP_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(PENDING_OTP_KEY);
  } catch {
    /* ignore storage errors */
  }
}

function remainingCooldown(sentAt: number | null): number {
  if (!sentAt) return 0;
  const elapsed = Math.floor((Date.now() - sentAt) / 1000);
  return Math.max(0, OTP_RESEND_COOLDOWN_SECONDS - elapsed);
}

type BusyMethod = 'email' | 'verify' | 'resend' | 'linkedin' | null;

const SignInScreen = () => {
  const { signInWithLinkedIn, sendEmailOtp, verifyEmailOtp } = useAuth();
  const initialPending = readPendingOtp();

  const [step, setStep] = useState<'email' | 'otp'>(initialPending ? 'otp' : 'email');
  const [email, setEmail] = useState(initialPending?.email ?? '');
  const [code, setCode] = useState('');
  const [sentAt, setSentAt] = useState<number | null>(initialPending?.sentAt ?? null);
  const [cooldown, setCooldown] = useState(() => remainingCooldown(initialPending?.sentAt ?? null));
  const [busy, setBusy] = useState<BusyMethod>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const missing = missingConfig();
  const disabled = busy !== null || missing.length > 0;

  useEffect(() => {
    if (!sentAt || cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown(remainingCooldown(sentAt));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sentAt, cooldown]);

  const handleSendCode = async (event?: FormEvent) => {
    event?.preventDefault();
    const targetEmail = normalizeEmail(email);
    const isResend = step === 'otp';
    setBusy(isResend ? 'resend' : 'email');
    setError(null);
    setNotice(null);
    try {
      await sendEmailOtp(targetEmail);
      const now = Date.now();
      setEmail(targetEmail);
      setSentAt(now);
      setCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      setCode('');
      setStep('otp');
      savePendingOtp({ email: targetEmail, sentAt: now });
      if (isResend) setNotice('A new code has been sent to your email.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a sign-in code. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyCode = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('verify');
    setError(null);
    setNotice(null);
    try {
      await verifyEmailOtp(email, code);
      savePendingOtp(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired code. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleLinkedIn = async () => {
    setBusy('linkedin');
    setError(null);
    setNotice(null);
    try {
      await signInWithLinkedIn();
      savePendingOtp(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'LinkedIn sign-in failed. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleChangeEmail = () => {
    setStep('email');
    setCode('');
    setSentAt(null);
    setCooldown(0);
    setError(null);
    setNotice(null);
    savePendingOtp(null);
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center bg-white px-8 text-center">
      <Logo />
      <h1 className="mt-8 text-xl font-bold text-slate-800">See how well you fit the job</h1>
      <p className="mt-2 max-w-xs text-sm text-slate-500">
        {step === 'email'
          ? 'Sign in to analyze your resume against any LinkedIn job posting.'
          : `Enter the ${OTP_LENGTH}-digit code sent to `}
        {step === 'otp' && <span className="font-medium text-slate-700">{email}</span>}
      </p>

      <div className="mt-6 w-full max-w-xs">
        {step === 'email' ? (
          <>
            <form onSubmit={handleSendCode} className="space-y-3" noValidate>
              <label htmlFor="signin-email" className="sr-only">
                Email address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  placeholder="Enter your email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={disabled}
                  required
                  className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-800 placeholder-gray-400 focus:border-[#4f46e5] focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={disabled || !email.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#4f46e5] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#4338ca] focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy === 'email' && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy === 'email' ? 'Sending code…' : 'Send code'}
              </button>
            </form>

            <div className="my-4 flex items-center gap-3 text-xs text-gray-400">
              <div className="h-px flex-1 bg-gray-200" />
              <span>or</span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>

            <button
              type="button"
              onClick={handleLinkedIn}
              disabled={disabled}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === 'linkedin' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LinkedInMark />}
              {busy === 'linkedin' ? 'Waiting for LinkedIn…' : 'Continue with LinkedIn'}
            </button>
          </>
        ) : (
          <form onSubmit={handleVerifyCode} className="space-y-3" noValidate>
            <label htmlFor="signin-otp" className="sr-only">
              {OTP_LENGTH}-digit verification code
            </label>
            <input
              id="signin-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={OTP_LENGTH}
              placeholder={'•'.repeat(OTP_LENGTH)}
              value={code}
              onChange={(e) => setCode(sanitizeOtp(e.target.value))}
              disabled={disabled}
              className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-center font-mono text-lg tracking-[0.25em] text-gray-800 placeholder-gray-300 focus:border-[#4f46e5] focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={disabled || code.length < 6}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#4f46e5] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#4338ca] focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === 'verify' && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy === 'verify' ? 'Verifying…' : 'Verify & sign in'}
            </button>

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={handleChangeEmail}
                disabled={busy !== null}
                className="inline-flex items-center gap-1 text-gray-500 hover:text-gray-700 disabled:opacity-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Change email
              </button>
              <button
                type="button"
                onClick={() => void handleSendCode()}
                disabled={disabled || cooldown > 0}
                className="font-medium text-[#4f46e5] hover:text-[#4338ca] disabled:cursor-not-allowed disabled:text-gray-400"
              >
                {busy === 'resend'
                  ? 'Sending…'
                  : cooldown > 0
                    ? `Resend in ${cooldown}s`
                    : 'Resend code'}
              </button>
            </div>
          </form>
        )}
      </div>

      {notice && (
        <p role="status" className="mt-4 max-w-xs rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 max-w-xs rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600">
          {error}
        </p>
      )}
      {missing.length > 0 && (
        <p role="alert" className="mt-4 max-w-xs rounded-lg border border-orange-200 bg-orange-50 p-3 text-xs text-orange-700">
          This build is missing configuration: {missing.join(', ')}.
        </p>
      )}

      <p className="mt-6 max-w-xs text-xs leading-relaxed text-gray-400">
        Your resume is sent to our server and processed by Google Gemini to produce your analysis. We do not
        store your resume or the job posting. By continuing you agree to the{' '}
        <a href={TERMS_URL} target="_blank" rel="noreferrer" className="underline">
          Terms &amp; Privacy Policy
        </a>
        .
      </p>
    </div>
  );
};

const LinkedInMark = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
    <path
      fill="#0A66C2"
      d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"
    />
  </svg>
);

export default SignInScreen;

import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { getItem, removeItems, setItem } from './storage';

// Supabase keeps its session (and the PKCE verifier) in chrome.storage.local, not localStorage,
// so it survives the panel iframe being recreated on every page.
const storage = {
  getItem: async (key: string) => (await getItem<string>(key)) ?? null,
  setItem: (key: string, value: string) => setItem(key, value),
  removeItem: (key: string) => removeItems(key),
};

export const supabase = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_ANON_KEY || 'missing', {
  auth: {
    flowType: 'pkce',
    storage,
    storageKey: 'intrvufit_auth',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

/** LinkedIn (OIDC) sign-in through Supabase using the browser's own OAuth window. */
export async function signInWithLinkedIn(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.identity) {
    throw new Error('Sign-in is only available inside the extension.');
  }
  const redirectTo = chrome.identity.getRedirectURL();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'linkedin_oidc',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error || !data.url) throw error ?? new Error('Could not start LinkedIn sign-in.');

  const responseUrl = await chrome.identity.launchWebAuthFlow({ url: data.url, interactive: true });
  if (!responseUrl) throw new Error('Sign-in was cancelled.');

  const params = new URL(responseUrl).searchParams;
  const oauthError = params.get('error');
  const oauthErrorDescription = params.get('error_description');
  if (oauthError || oauthErrorDescription) {
    if (oauthError === 'user_cancelled_login' || oauthError === 'access_denied') {
      throw new Error('Sign-in was cancelled.');
    }
    throw new Error(oauthErrorDescription || oauthError || 'LinkedIn sign-in failed.');
  }

  const code = params.get('code');
  if (!code) throw new Error('Sign-in was cancelled.');

  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) throw exchangeError;
}

export const OTP_LENGTH = 6;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function sanitizeOtp(code: string): string {
  return code.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

function friendlyOtpError(error: { message?: string; status?: number }, fallback: string): Error {
  const message = error.message ?? '';
  const lower = message.toLowerCase();
  if (error.status === 429 || lower.includes('rate limit') || lower.includes('security purposes')) {
    return new Error('Too many requests. Please wait a minute and try again.');
  }
  if (lower.includes('expired') || (lower.includes('invalid') && lower.includes('token'))) {
    return new Error('That code is invalid or expired. Please check it or request a new one.');
  }
  if (lower.includes('invalid') && lower.includes('email')) {
    return new Error('Please enter a valid email address.');
  }
  return new Error(message || fallback);
}

/** Sends a one-time sign-in code to the user's email address via Supabase. */
export async function sendEmailOtp(email: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error('Please enter a valid email address.');
  }
  const { error } = await supabase.auth.signInWithOtp({
    email: normalized,
    options: { shouldCreateUser: true },
  });
  if (error) throw friendlyOtpError(error, 'Could not send a sign-in code. Please try again.');
}

/** Verifies the numeric OTP code sent to the user's email and establishes a session. */
export async function verifyEmailOtp(email: string, code: string): Promise<void> {
  const normalized = normalizeEmail(email);
  const token = sanitizeOtp(code);
  if (token.length < 6) {
    throw new Error(`Please enter the ${OTP_LENGTH}-digit code from your email.`);
  }
  const { error } = await supabase.auth.verifyOtp({
    email: normalized,
    token,
    type: 'email',
  });
  if (error) throw friendlyOtpError(error, 'Invalid or expired code. Please try again.');
}

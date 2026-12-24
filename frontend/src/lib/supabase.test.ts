import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authMocks = vi.hoisted(() => ({
  signInWithOAuth: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: authMocks,
  }),
}));

import { OTP_LENGTH, normalizeEmail, sanitizeOtp, sendEmailOtp, signInWithLinkedIn, verifyEmailOtp } from './supabase';

const REDIRECT_URL = 'https://ext-id.chromiumapp.org/';
const originalChrome = (globalThis as { chrome?: unknown }).chrome;

function setChromeIdentity(launchWebAuthFlow: ReturnType<typeof vi.fn>) {
  (globalThis as { chrome?: unknown }).chrome = {
    identity: {
      getRedirectURL: () => REDIRECT_URL,
      launchWebAuthFlow,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  (globalThis as { chrome?: unknown }).chrome = originalChrome;
});

describe('helpers', () => {
  it('normalizes emails and sanitizes OTP codes to digits capped at OTP_LENGTH', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(sanitizeOtp('123-456 78')).toBe('123456'.slice(0, OTP_LENGTH));
  });
});

describe('signInWithLinkedIn', () => {
  it('runs LinkedIn OIDC flow and exchanges the returned code for a session', async () => {
    const launchWebAuthFlow = vi.fn().mockResolvedValue(`${REDIRECT_URL}?code=abc123`);
    setChromeIdentity(launchWebAuthFlow);
    authMocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://supabase.test/oauth' }, error: null });
    authMocks.exchangeCodeForSession.mockResolvedValue({ error: null });

    await signInWithLinkedIn();

    expect(authMocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'linkedin_oidc',
      options: { redirectTo: REDIRECT_URL, skipBrowserRedirect: true },
    });
    expect(launchWebAuthFlow).toHaveBeenCalledWith({ url: 'https://supabase.test/oauth', interactive: true });
    expect(authMocks.exchangeCodeForSession).toHaveBeenCalledWith('abc123');
  });

  it('surfaces LinkedIn OAuth error descriptions instead of silently reporting cancel', async () => {
    setChromeIdentity(
      vi.fn().mockResolvedValue(`${REDIRECT_URL}?error=unauthorized_scope_error&error_description=Scope+not+allowed`),
    );
    authMocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://supabase.test/oauth' }, error: null });

    await expect(signInWithLinkedIn()).rejects.toThrow('Scope not allowed');
    expect(authMocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('treats user cancellation cleanly', async () => {
    setChromeIdentity(vi.fn().mockResolvedValue(`${REDIRECT_URL}?error=user_cancelled_login`));
    authMocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://supabase.test/oauth' }, error: null });

    await expect(signInWithLinkedIn()).rejects.toThrow('Sign-in was cancelled.');
  });
});

describe('sendEmailOtp', () => {
  it('rejects invalid email addresses before calling Supabase', async () => {
    await expect(sendEmailOtp('not-an-email')).rejects.toThrow('Please enter a valid email address.');
    expect(authMocks.signInWithOtp).not.toHaveBeenCalled();
  });

  it('trims and lowercases email and allows account creation', async () => {
    authMocks.signInWithOtp.mockResolvedValue({ error: null });

    await sendEmailOtp('  Test@Example.com ');

    expect(authMocks.signInWithOtp).toHaveBeenCalledWith({
      email: 'test@example.com',
      options: { shouldCreateUser: true },
    });
  });

  it('maps rate limit errors to a friendly message', async () => {
    authMocks.signInWithOtp.mockResolvedValue({
      error: { message: 'For security purposes, you can only request this after 45 seconds.', status: 429 },
    });

    await expect(sendEmailOtp('test@example.com')).rejects.toThrow(
      'Too many requests. Please wait a minute and try again.',
    );
  });
});

describe('verifyEmailOtp', () => {
  it('sanitizes pasted codes and verifies with type "email"', async () => {
    authMocks.verifyOtp.mockResolvedValue({ error: null });

    await verifyEmailOtp(' User@Example.com ', ' 123 - 456 ');

    expect(authMocks.verifyOtp).toHaveBeenCalledWith({
      email: 'user@example.com',
      token: '123456',
      type: 'email',
    });
  });

  it('maps expired token errors to a friendly message', async () => {
    authMocks.verifyOtp.mockResolvedValue({
      error: { message: 'Token has expired or is invalid', status: 403 },
    });

    await expect(verifyEmailOtp('user@example.com', '123456')).rejects.toThrow(
      'That code is invalid or expired. Please check it or request a new one.',
    );
  });
});

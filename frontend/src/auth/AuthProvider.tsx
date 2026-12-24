import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { clearAnalysisCache } from '../lib/analysisCache';
import { clearByok } from '../lib/byok';
import { clearResume } from '../lib/resumeStore';
import { sendEmailOtp, signInWithLinkedIn, supabase, verifyEmailOtp } from '../lib/supabase';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface AuthContextValue {
  status: Status;
  userId: string | null;
  email: string | null;
  /** Display name and profile picture from the sign-in provider (e.g. LinkedIn), when it shares them. */
  name: string | null;
  avatarUrl: string | null;
  signInWithLinkedIn: () => Promise<void>;
  sendEmailOtp: (email: string) => Promise<void>;
  verifyEmailOtp: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** A fresh access token (refreshed automatically when it is about to expire). */
  getToken: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** A text field from the provider's profile (Supabase keeps it in user_metadata). */
function profileText(session: Session | null, key: string): string | null {
  const value = session?.user.user_metadata?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function clearLocalAccountData(): Promise<void> {
  // Saved results contain resume details and personal API keys must never linger across accounts.
  await clearAnalysisCache();
  await clearByok();
  await clearResume();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setSession(data.session);
        setStatus(data.session ? 'signedIn' : 'signedOut');
      })
      .catch(() => active && setStatus('signedOut'));

    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'SIGNED_OUT') {
        void clearLocalAccountData().catch(() => undefined);
      }
      setSession(next);
      setStatus(next ? 'signedIn' : 'signedOut');
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const getToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error('Please sign in to continue.');
    return data.session.access_token;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      userId: session?.user.id ?? null,
      email: session?.user.email ?? null,
      name: profileText(session, 'full_name') ?? profileText(session, 'name'),
      avatarUrl: profileText(session, 'avatar_url') ?? profileText(session, 'picture'),
      signInWithLinkedIn,
      sendEmailOtp,
      verifyEmailOtp,
      signOut: async () => {
        await clearLocalAccountData();
        // Local scope only: this Supabase project is shared with other products (e.g. TalentMatch),
        // so signing out of the extension must not revoke the user's sessions elsewhere.
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (error) throw error;
      },
      getToken,
    }),
    [status, session, getToken],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

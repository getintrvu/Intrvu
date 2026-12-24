import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthProvider';
import { STORAGE_KEYS } from '../extension/constants';
import { getItem, setItem } from '../lib/storage';

const { signOut, onAuthStateChange } = vi.hoisted(() => ({
  signOut: vi.fn(),
  onAuthStateChange: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({
  signInWithLinkedIn: vi.fn(),
  sendEmailOtp: vi.fn(),
  verifyEmailOtp: vi.fn(),
  supabase: { auth: {
    getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'a@example.com', user_metadata: {} } } } }),
    onAuthStateChange,
    signOut,
  } },
}));

function Account() {
  const auth = useAuth();
  return <button onClick={() => void auth.signOut()}>Sign out</button>;
}

beforeEach(() => {
  localStorage.clear();
  signOut.mockResolvedValue({ error: null });
  onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
});

it('removes private data before signing out with local scope only', async () => {
  for (const key of [STORAGE_KEYS.resume, STORAGE_KEYS.analysisCache, STORAGE_KEYS.byok]) {
    await setItem(key, 'private-data');
  }
  signOut.mockImplementation(async () => {
    expect(await getItem(STORAGE_KEYS.resume)).toBeUndefined();
    expect(await getItem(STORAGE_KEYS.analysisCache)).toBeUndefined();
    expect(await getItem(STORAGE_KEYS.byok)).toBeUndefined();
    return { error: null };
  });
  render(<AuthProvider><Account /></AuthProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(signOut).toHaveBeenCalledWith({ scope: 'local' }));
});

it('clears private data on an unexpected SIGNED_OUT auth event', async () => {
  let listener: ((event: string, session: null) => void) | undefined;
  onAuthStateChange.mockImplementation((cb: (event: string, session: null) => void) => {
    listener = cb;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  for (const key of [STORAGE_KEYS.resume, STORAGE_KEYS.analysisCache, STORAGE_KEYS.byok]) {
    await setItem(key, 'private-data');
  }
  render(<AuthProvider><Account /></AuthProvider>);
  await waitFor(() => expect(listener).toBeDefined());
  await act(async () => {
    listener?.('SIGNED_OUT', null);
  });
  await waitFor(async () => {
    expect(await getItem(STORAGE_KEYS.resume)).toBeUndefined();
    expect(await getItem(STORAGE_KEYS.analysisCache)).toBeUndefined();
    expect(await getItem(STORAGE_KEYS.byok)).toBeUndefined();
  });
});

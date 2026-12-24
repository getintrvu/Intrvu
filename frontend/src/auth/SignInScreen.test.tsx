import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SignInScreen from './SignInScreen';

const auth = vi.hoisted(() => ({
  signInWithLinkedIn: vi.fn(),
  sendEmailOtp: vi.fn(),
  verifyEmailOtp: vi.fn(),
}));

const missingConfig = vi.hoisted(() => vi.fn(() => [] as string[]));

vi.mock('./AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('../lib/config', () => ({
  TERMS_URL: 'https://example.com/terms',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
  missingConfig,
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  missingConfig.mockReturnValue([]);
  auth.signInWithLinkedIn.mockResolvedValue(undefined);
  auth.sendEmailOtp.mockResolvedValue(undefined);
  auth.verifyEmailOtp.mockResolvedValue(undefined);
});

describe('SignInScreen', () => {
  it('shows Email + OTP entry and LinkedIn button instead of Google', () => {
    render(<SignInScreen />);
    expect(screen.getByPlaceholderText('Enter your email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue with LinkedIn' })).toBeInTheDocument();
    expect(screen.queryByText(/Google/)).toBeInTheDocument(); // privacy disclaimer mentions Gemini
    expect(screen.queryByRole('button', { name: /Google/i })).not.toBeInTheDocument();
  });

  it('sends OTP, sanitizes pasted 6-digit code, and verifies it', async () => {
    render(<SignInScreen />);

    fireEvent.change(screen.getByPlaceholderText('Enter your email'), { target: { value: '  Asha@Example.COM ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));

    await waitFor(() => expect(auth.sendEmailOtp).toHaveBeenCalledWith('asha@example.com'));
    expect(screen.getByText('asha@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();

    const otpInput = screen.getByLabelText('6-digit verification code');
    fireEvent.change(otpInput, { target: { value: '123-456' } });
    expect(otpInput).toHaveValue('123456');

    fireEvent.click(screen.getByRole('button', { name: 'Verify & sign in' }));
    await waitFor(() => expect(auth.verifyEmailOtp).toHaveBeenCalledWith('asha@example.com', '123456'));
    expect(sessionStorage.getItem('intrvufit_pending_otp')).toBeNull();
  });

  it('lets the user go back and change email from the OTP step', async () => {
    render(<SignInScreen />);

    fireEvent.change(screen.getByPlaceholderText('Enter your email'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await screen.findByLabelText('6-digit verification code');

    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(screen.getByPlaceholderText('Enter your email')).toBeInTheDocument();
    expect(sessionStorage.getItem('intrvufit_pending_otp')).toBeNull();
  });

  it('starts LinkedIn sign-in and displays errors', async () => {
    auth.signInWithLinkedIn.mockRejectedValueOnce(new Error('Sign-in was cancelled.'));
    render(<SignInScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue with LinkedIn' }));

    await waitFor(() => expect(auth.signInWithLinkedIn).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in was cancelled.');
  });

  it('disables sign-in actions when required config is missing', () => {
    missingConfig.mockReturnValue(['VITE_SUPABASE_URL']);
    render(<SignInScreen />);

    expect(screen.getByPlaceholderText('Enter your email')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send code' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Continue with LinkedIn' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('VITE_SUPABASE_URL');
  });
});

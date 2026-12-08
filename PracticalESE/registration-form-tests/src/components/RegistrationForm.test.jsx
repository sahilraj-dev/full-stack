import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RegistrationForm from './RegistrationForm';

describe('RegistrationForm', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows validation errors when submitted empty and does not call API', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<RegistrationForm />);

    await user.click(screen.getByRole('button', { name: /register/i }));

    expect(screen.getByText('Full name is required.')).toBeInTheDocument();
    expect(screen.getByText('Email is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
    expect(screen.getByText('Please confirm your password.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows validation errors for invalid email, short password, and mismatched passwords', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<RegistrationForm />);

    await user.type(screen.getByLabelText(/full name/i), 'Sahil Raj');
    await user.type(screen.getByLabelText(/email address/i), 'not-an-email');
    await user.type(screen.getByLabelText(/^password$/i), 'short');
    await user.type(screen.getByLabelText(/confirm password/i), 'different');

    await user.click(screen.getByRole('button', { name: /register/i }));

    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 8 characters.')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('submits valid data successfully and displays confirmation message', async () => {
    let resolveFetch;
    const fetchSpy = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<RegistrationForm />);

    await user.type(screen.getByLabelText(/full name/i), 'Sahil Raj');
    await user.type(screen.getByLabelText(/email address/i), 'sahil@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass123');
    await user.type(screen.getByLabelText(/confirm password/i), 'StrongPass123');

    await user.click(screen.getByRole('button', { name: /register/i }));

    const submitButton = screen.getByRole('button', { name: /creating account/i });
    expect(submitButton).toBeDisabled();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Sahil Raj',
        email: 'sahil@example.com',
        password: 'StrongPass123',
      }),
    });

    resolveFetch({
      ok: true,
      json: async () => ({
        message: 'Account created for sahil@example.com',
      }),
    });

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Account created for sahil@example.com');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /register/i })).toBeEnabled();
    });
    expect(screen.getByLabelText(/full name/i)).toHaveValue('');
    expect(screen.getByLabelText(/email address/i)).toHaveValue('');
  });

  it('handles a mocked API error response (HTTP 409)', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ message: 'Email is already registered.' }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<RegistrationForm />);

    await user.type(screen.getByLabelText(/full name/i), 'Sahil Raj');
    await user.type(screen.getByLabelText(/email address/i), 'sahil@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass123');
    await user.type(screen.getByLabelText(/confirm password/i), 'StrongPass123');

    await user.click(screen.getByRole('button', { name: /register/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Email is already registered.');
    expect(screen.getByRole('button', { name: /register/i })).toBeEnabled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('handles a mocked network failure from fetch', async () => {
    const fetchSpy = vi.fn().mockRejectedValueOnce(new Error('Network connection lost'));
    vi.stubGlobal('fetch', fetchSpy);
    const user = userEvent.setup();

    render(<RegistrationForm />);

    await user.type(screen.getByLabelText(/full name/i), 'Sahil Raj');
    await user.type(screen.getByLabelText(/email address/i), 'sahil@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass123');
    await user.type(screen.getByLabelText(/confirm password/i), 'StrongPass123');

    await user.click(screen.getByRole('button', { name: /register/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Network connection lost');
    expect(screen.getByRole('button', { name: /register/i })).toBeEnabled();
  });
});

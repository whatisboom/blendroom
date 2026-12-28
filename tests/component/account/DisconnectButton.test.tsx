import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { signOut, useSession } from 'next-auth/react';
import { DisconnectButton } from '@/components/account/DisconnectButton';

vi.mock('next-auth/react', () => ({ useSession: vi.fn(), signOut: vi.fn() }));

const fetchMock = vi.fn();

function signedIn() {
  vi.mocked(useSession).mockReturnValue({
    data: { user: { id: 'u1', spotifyId: 'u1' }, accessToken: 't', expires: '2099-01-01' },
    status: 'authenticated',
    update: vi.fn(),
  });
}

describe('DisconnectButton', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('points signed-out visitors to the Spotify apps page', () => {
    vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated', update: vi.fn() });

    render(<DisconnectButton />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /spotify apps/i })).toHaveAttribute(
      'href',
      'https://www.spotify.com/account/apps/'
    );
  });

  it('deletes the data, signs out without redirecting, and confirms', async () => {
    signedIn();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(await screen.findByText(/your blendroom data is deleted/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/disconnect', { method: 'POST' });
    expect(signOut).toHaveBeenCalledWith({ redirect: false });
  });

  it('does nothing when the confirmation is cancelled', () => {
    signedIn();
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the error and stays signed in when the request fails', async () => {
    signedIn();
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Could not remove you from every session. Try again.' }),
    });

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove you from every session');
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /disconnect/i })).toBeEnabled();
  });

  it('asks to sign in again when the request is redirected to the login page', async () => {
    signedIn();
    fetchMock.mockResolvedValue({ ok: true, redirected: true, status: 200 });

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in again to disconnect.');
    expect(signOut).not.toHaveBeenCalled();
  });

  it('asks to sign in again on a 401', async () => {
    signedIn();
    fetchMock.mockResolvedValue({ ok: false, status: 401 });

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in again to disconnect.');
    expect(signOut).not.toHaveBeenCalled();
  });

  it('disables the button while the request is in flight', () => {
    signedIn();
    fetchMock.mockReturnValue(new Promise(() => {}));

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(screen.getByRole('button', { name: 'Disconnecting...' })).toBeDisabled();
  });

  it('says the data is deleted when only signing out fails', async () => {
    signedIn();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.mocked(signOut).mockRejectedValueOnce(new Error('Failed to fetch'));

    render(<DisconnectButton />);
    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your data is deleted, but signing out failed. Try again.'
    );
  });
});

import { describe, it, expect, vi } from 'vitest';
import { errorDetails } from '@/lib/utils/log-error';
import { authOptions } from '@/auth';

describe('errorDetails', () => {
  it('drops Redis command arguments and keeps the cause', () => {
    const command = { name: 'srem', args: ['user:u1', 's1'] };
    const cause = Object.assign(new Error('socket closed'), { code: 'ECONNRESET', command });
    const error = Object.assign(new Error('OOM command not allowed', { cause }), { command });

    const result = errorDetails(error);

    expect(JSON.stringify(result)).not.toContain('user:u1');
    expect(result).toMatchObject({
      name: 'Error',
      message: 'OOM command not allowed',
      cause: { message: 'socket closed', code: 'ECONNRESET' },
    });
    expect(result.stack).toBeDefined();
  });

  it('drops headers and body but keeps the status code', () => {
    const result = errorDetails({
      message: 'Forbidden',
      statusCode: 403,
      headers: { authorization: 'Bearer secret' },
      body: { id: 'u1' },
    });

    expect(result).toEqual({ message: 'Forbidden', statusCode: 403 });
  });

  it('stops following a cause chain that loops', () => {
    const error = new Error('loop');
    error.cause = error;

    expect(errorDetails(error).cause?.cause?.cause?.cause).toBeUndefined();
  });
});

describe('NextAuth logger', () => {
  it('logs the error without the profile next-auth passes alongside it', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    authOptions.logger?.error?.('OAUTH_PARSE_PROFILE_ERROR', {
      error: new Error('Profile id is missing'),
      OAuthProfile: { display_name: 'Ada' },
    });

    expect(consoleError).toHaveBeenCalledWith(
      '[NextAuth] OAUTH_PARSE_PROFILE_ERROR',
      expect.objectContaining({ message: 'Profile id is missing' })
    );
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Ada');
    consoleError.mockRestore();
  });

  it('replaces a code that is not a next-auth error code, since clients can post their own', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    authOptions.logger?.error?.('fake\n[Disconnect] user u1 deleted', new Error('posted'));

    expect(consoleError).toHaveBeenCalledWith(
      '[NextAuth] UNRECOGNIZED_CODE',
      expect.objectContaining({ message: 'posted' })
    );
    consoleError.mockRestore();
  });

  it('logs only the code for an error a client posted, since its text is whatever the sender chose', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    authOptions.logger?.error?.('CLIENT_FETCH_ERROR', {
      error: { name: 'Error', message: 'user u1 did something' },
      message: 'user u1 did something',
      client: 'true',
    });

    expect(consoleError).toHaveBeenCalledWith('[NextAuth] CLIENT_FETCH_ERROR');
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('u1');
    consoleError.mockRestore();
  });
});

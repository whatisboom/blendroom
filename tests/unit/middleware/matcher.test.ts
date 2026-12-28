// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { config } from '@/middleware';

const requiresSignIn = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe('middleware matcher', () => {
  it.each(['/', '/login', '/privacy', '/api/auth/session'])('leaves %s public', (url) => {
    expect(requiresSignIn(url)).toBe(false);
  });

  it.each(['/session/abc', '/privacy-settings', '/login-help', '/api/authors'])(
    'requires sign-in for %s, even when it starts like a public path',
    (url) => {
      expect(requiresSignIn(url)).toBe(true);
    }
  );
});

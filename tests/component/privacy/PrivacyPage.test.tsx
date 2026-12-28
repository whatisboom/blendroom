import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useSession } from 'next-auth/react';
import PrivacyPage from '@/app/privacy/page';
import { SESSION_TTL_SECONDS } from '@/lib/constants';
import { formatDuration } from '@/lib/utils/format-duration';

vi.mock('next-auth/react', () => ({ useSession: vi.fn(), signOut: vi.fn() }));

describe('PrivacyPage', () => {
  beforeEach(() => {
    process.env.PRIVACY_OPERATOR_NAME = 'Test Operator';
    process.env.PRIVACY_CONTACT_EMAIL = 'privacy@example.com';
    vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated', update: vi.fn() });
  });

  afterEach(() => {
    delete process.env.PRIVACY_OPERATOR_NAME;
    delete process.env.PRIVACY_CONTACT_EMAIL;
  });

  it('names the operator and links their contact address', () => {
    render(<PrivacyPage />);

    expect(screen.getAllByText(/Test Operator/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'privacy@example.com' })).toHaveAttribute(
      'href',
      'mailto:privacy@example.com'
    );
  });

  it('states the expiry from the session TTL', () => {
    render(<PrivacyPage />);

    const expiry = `after ${formatDuration(SESSION_TTL_SECONDS)} without any activity`;
    expect(screen.getByText(new RegExp(expiry))).toBeInTheDocument();
  });
});

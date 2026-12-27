import { describe, it, expect } from 'vitest';
import { formatDuration } from '@/lib/utils/format-duration';

describe('formatDuration', () => {
  it('uses hours for whole hours', () => {
    expect(formatDuration(60 * 60 * 24)).toBe('24 hours');
    expect(formatDuration(60 * 60)).toBe('1 hour');
  });

  it('falls back to minutes for partial hours', () => {
    expect(formatDuration(90 * 60)).toBe('90 minutes');
    expect(formatDuration(60)).toBe('1 minute');
  });
});

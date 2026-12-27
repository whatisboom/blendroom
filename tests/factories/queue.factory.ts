import type { QueueItem } from '@/types';
import { createMockSpotifyTrack } from './spotify.factory';

export function createMockQueue(trackIds: string[]): QueueItem[] {
  return trackIds.map((id, position) => ({
    track: createMockSpotifyTrack({ id }),
    position,
    addedBy: 'algorithm',
    addedAt: 0,
    isStable: position < 3,
  }));
}

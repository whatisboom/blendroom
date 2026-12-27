import { beforeEach, vi } from 'vitest';
import { SessionService } from '@/lib/services/session.service';
import { MockSessionStore } from '../../mocks/mock-store';

const serviceMocks = vi.hoisted(() => ({
  analyzeUserTaste: vi.fn(),
  regenerateQueue: vi.fn(() => []),
}));

vi.mock('@/lib/services/taste-analysis.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/services/taste-analysis.service')>()),
  TasteAnalysisService: vi.fn(function () {
    return { analyzeUserTaste: serviceMocks.analyzeUserTaste };
  }),
}));
vi.mock('@/lib/services/queue-generation.service', () => ({
  QueueGenerationService: vi.fn(function () {
    return { regenerateQueue: serviceMocks.regenerateQueue };
  }),
}));
vi.mock('@/lib/websocket/server', () => ({
  broadcastToSession: vi.fn(),
}));
vi.mock('nanoid', () => ({
  nanoid: () => 'test-session-id',
}));
vi.mock('@/lib/utils/session-code', () => ({
  generateSessionCode: () => 'ABC123',
}));

export { serviceMocks };

export const TEST_ACCESS_TOKEN = 'test-token';

export function setupSessionServiceTest() {
  let store: MockSessionStore;
  let service: SessionService;

  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.regenerateQueue.mockImplementation(() => []);
    store = new MockSessionStore();
    service = new SessionService(store, TEST_ACCESS_TOKEN);
  });

  return {
    getStore: () => store,
    getService: () => service,
  };
}

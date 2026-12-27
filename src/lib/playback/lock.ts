const tails = new Map<string, Promise<void>>();

/** Serializes queue changes per session so concurrent track-change reports advance the queue once */
export async function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(sessionId) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  tails.set(sessionId, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(sessionId) === tail) {
      tails.delete(sessionId);
    }
  }
}

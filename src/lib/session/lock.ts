const tails = new Map<string, Promise<void>>();

/** Every read-modify-write of a session runs under this, or a slow writer saves a stale copy over newer changes */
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

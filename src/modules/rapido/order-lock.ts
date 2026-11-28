/**
 * One-at-a-time per order, inside this Node process.
 *
 * The Rapido webhook and the hourly sync job run in the same backend process
 * and can reach the same order at the same moment. Without this, both could
 * read "unpaid" and each create a payment collection (paid twice). Each caller
 * re-reads the order inside the lock, so the second one sees the first one's
 * writes.
 */
const tails = new Map<string, Promise<void>>()

export async function withOrderLock<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve()
  const run = prev.then(fn)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  tails.set(key, tail)
  try {
    return await run
  } finally {
    if (tails.get(key) === tail) tails.delete(key)
  }
}

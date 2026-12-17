// Wraps any promise: if it takes longer than `ms`, give up with a clear error.
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not answer within ${ms} ms`)), ms);
  });
  // Whichever finishes first wins. Then we clear the timer so it can't keep the app alive.
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
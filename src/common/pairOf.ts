// friends/pair.ts: the one place that knows the low/high rule
export const pairOf = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x < y ? { userLow: x, userHigh: y } : { userLow: y, userHigh: x };
};
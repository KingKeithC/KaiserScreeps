/**
 * Base interface for a per-tick cache for game objects.
 */
export interface TickCacheBase {
  tick: number;
}

/**
 *
 * Retrieves the cache object for the current tick, creating it if necessary.
 *
 * @param target The object on which to store the cache.
 * @param key The symbol key under which the cache is stored.
 * @param create A function that creates the cache object if it doesn't exist or is stale.
 * @returns The cache object for the current tick.
 */
export function GetOrCreateCache<T extends TickCacheBase>(
  target: object,
  key: symbol,
  create: () => Omit<T, 'tick'>,
): T {
  const holder = target as Record<symbol, T | undefined>;
  const existing = holder[key];
  if (existing?.tick === Game.time) return existing;
  return (holder[key] = { ...create(), tick: Game.time } as T);
}

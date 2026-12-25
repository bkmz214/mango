export function canRefresh<T extends object>(queue: T[], index: number, automatic: WeakSet<T>, scope: string, seeded: boolean) {
  return scope === 'all' && !seeded && index >= 0 && index < queue.length - 1 &&
    queue.slice(index).every(item => automatic.has(item))
}

export function replaceTail<T>(queue: T[], snapshot: T[], index: number, fresh: T[]) {
  return queue === snapshot && fresh.length >= 3 ? [...queue.slice(0, index + 1), ...fresh] : queue
}

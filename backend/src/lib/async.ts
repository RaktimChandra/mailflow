export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Fire-and-forget with a guaranteed catch, so secondary work never crashes the caller. */
export function background(task: Promise<unknown>, onError: (err: unknown) => void): void {
  task.catch(onError);
}

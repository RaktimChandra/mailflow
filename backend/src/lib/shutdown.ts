import { logger } from './logger.js';

type Step = { name: string; run: () => Promise<unknown> | unknown };

/**
 * Ordered graceful shutdown on SIGTERM/SIGINT (docker stop, Ctrl-C, deploys).
 * Steps run in registration order; a hard deadline guarantees exit even if
 * a dependency hangs, because a stuck process blocks the next deploy.
 */
export function installShutdown(steps: Step[], deadlineMs = 25_000): void {
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    const timer = setTimeout(() => {
      logger.error('shutdown deadline exceeded, forcing exit');
      process.exit(1);
    }, deadlineMs);
    timer.unref();
    for (const step of steps) {
      try {
        await step.run();
      } catch (err) {
        logger.warn({ err, step: step.name }, 'shutdown step failed');
      }
    }
    logger.info('shutdown complete');
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));
}

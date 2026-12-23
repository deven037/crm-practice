/**
 * The free API host sleeps after a quiet spell and needs up to a minute to wake. Until then requests
 * fail without an answer from Harbor itself. whenAwake keeps asking instead of giving up at once.
 */

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};

/** No answer from Harbor: the request never got through, or the host answered in its place. */
export function isAsleep(error: unknown): boolean {
  const status = statusOf(error);
  return status === undefined || status === 502 || status === 503 || status === 504;
}

/** Whether the server refused this session. Anything else says nothing about being signed in. */
export function endsSession(error: unknown): boolean {
  const status = statusOf(error);
  return status === 401 || status === 403;
}

export const NOT_ANSWERING = 'Harbor isn’t answering. Check your internet connection, then try again.';

export interface AwakeOptions {
  /** Which failures are worth another try. Default: isAsleep. */
  retry?: (error: unknown) => boolean;
  /** Called once, when the first try fails and it starts waiting. */
  onWaking?: () => void;
  /** True once nobody needs the answer any more. */
  cancelled?: () => boolean;
  /** How long to keep trying, and the pause between tries. */
  giveUpAfterMs?: number;
  pauseMs?: number;
}

export async function whenAwake<T>(ask: () => Promise<T>, options: AwakeOptions = {}): Promise<T> {
  const { retry = isAsleep, onWaking, cancelled = () => false, giveUpAfterMs = 90_000, pauseMs = 3_000 } = options;
  const started = Date.now();
  let waking = false;
  for (;;) {
    try {
      return await ask();
    } catch (error) {
      if (cancelled() || !retry(error) || Date.now() - started >= giveUpAfterMs) throw error;
      if (!waking) { waking = true; onWaking?.(); }
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      if (cancelled()) throw error;
    }
  }
}

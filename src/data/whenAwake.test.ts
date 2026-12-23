import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endsSession, isAsleep, whenAwake } from './whenAwake';

const answer = (status: number) => Object.assign(new Error(`Request failed (${status})`), { status });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('telling a sleeping server from an answer', () => {
  it('reads no answer and the host’s own 502, 503 and 504 as asleep', () => {
    expect(isAsleep(new TypeError('Failed to fetch'))).toBe(true);
    for (const status of [502, 503, 504]) expect(isAsleep(answer(status))).toBe(true);
    for (const status of [400, 401, 403, 422, 429, 500]) expect(isAsleep(answer(status))).toBe(false);
  });

  it('ends a session only when the server refuses it', () => {
    expect(endsSession(answer(401))).toBe(true);
    expect(endsSession(answer(403))).toBe(true);
    expect(endsSession(answer(503))).toBe(false);
    expect(endsSession(new TypeError('Failed to fetch'))).toBe(false);
  });
});

describe('waiting for the server to wake', () => {
  it('asks again until it answers, and says once that it is waiting', async () => {
    const onWaking = vi.fn();
    const ask = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(answer(503)).mockResolvedValue('hello');
    const result = whenAwake(ask, { onWaking });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(result).resolves.toBe('hello');
    expect(ask).toHaveBeenCalledTimes(3);
    expect(onWaking).toHaveBeenCalledTimes(1);
  });

  it('passes a real answer straight on', async () => {
    const onWaking = vi.fn();
    const ask = vi.fn().mockRejectedValue(answer(401));
    await expect(whenAwake(ask, { onWaking })).rejects.toMatchObject({ status: 401 });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(onWaking).not.toHaveBeenCalled();
  });

  it('gives up after a minute and a half', async () => {
    const ask = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const result = whenAwake(ask).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(89_000);
    const before = ask.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await result).toBe('Failed to fetch');
    expect(ask.mock.calls.length - before).toBeLessThanOrEqual(1);
  });

  it('stops asking once nobody is waiting', async () => {
    let left = false;
    const ask = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const result = whenAwake(ask, { cancelled: () => left }).catch(() => 'stopped');
    await vi.advanceTimersByTimeAsync(0);
    left = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toBe('stopped');
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

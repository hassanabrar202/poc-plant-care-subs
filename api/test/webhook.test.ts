import { beforeEach, describe, expect, it } from 'vitest';
import { createApp, type Deps } from '../src/app';
import type { StoreEvent } from '../src/entitlement';
import { MemoryRepo } from '../src/repo';
import { sign } from '../src/signature';

const SECRET = 'test-secret';
const USER = 'user-0001';
const DAY = 86_400_000;
let clock: number;
let repo: MemoryRepo;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 1);
  repo = new MemoryRepo();
  const deps: Deps = { repo, webhookSecret: SECRET, now: () => clock };
  app = createApp(() => deps);
});

const event = (over: Partial<StoreEvent> = {}): StoreEvent => ({
  id: 'evt_a', type: 'RENEWAL', app_user_id: USER, product_id: 'plus_monthly',
  event_at_ms: clock, expires_at_ms: clock + 30 * DAY, ...over,
});

async function deliver(e: StoreEvent, opts: { signature?: string } = {}) {
  const raw = JSON.stringify(e);
  const res = await app.request('/api/webhooks/store', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-store-signature': opts.signature ?? (await sign(SECRET, raw)) },
    body: raw,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const me = async () => (await (await app.request(`/api/me?user=${USER}`)).json()) as any;
const sim = async (action: string) =>
  (await (await app.request('/api/sim', { method: 'POST', body: JSON.stringify({ user: USER, action }) })).json()) as any;

describe('store webhook', () => {
  it('rejects an unsigned or wrongly signed event and stores nothing', async () => {
    const bad = await deliver(event(), { signature: 'f'.repeat(64) });
    expect(bad.status).toBe(401);
    expect(repo.events.size).toBe(0);
    expect((await me()).entitlement.access).toBe(false);
  });

  it('rejects a signed body that was changed after signing', async () => {
    const raw = JSON.stringify(event());
    const res = await app.request('/api/webhooks/store', {
      method: 'POST',
      headers: { 'x-store-signature': await sign(SECRET, raw) },
      body: raw.replace('plus_monthly', 'plus_yearly'),
    });
    expect(res.status).toBe(401);
  });

  it('answers 400 to a signed body that is not a store event', async () => {
    const raw = JSON.stringify({ hello: 'world' });
    const res = await app.request('/api/webhooks/store', { method: 'POST', headers: { 'x-store-signature': await sign(SECRET, raw) }, body: raw });
    expect(res.status).toBe(400);
  });

  it('applies a valid event and unlocks the paid plants on the server', async () => {
    const before = await me();
    expect(before.plants.filter((p: any) => p.locked)).toHaveLength(5);
    expect(before.plants[4].job).toBeUndefined(); // locked content is not sent at all

    const r = await deliver(event());
    expect(r).toEqual({ status: 200, body: { status: 200, outcome: 'applied' } });

    const after = await me();
    expect(after.entitlement.access).toBe(true);
    expect(after.plants.filter((p: any) => p.locked)).toHaveLength(0);
    expect(after.plants[4].job).toBeTypeOf('string');
  });

  it('applies a retried event once: same id, second delivery is a duplicate', async () => {
    await deliver(event({ id: 'evt_trial', type: 'TRIAL_STARTED', expires_at_ms: clock + 7 * DAY }));
    clock += DAY;
    await deliver(event({ id: 'evt_cancel', type: 'CANCELLATION', event_at_ms: clock, expires_at_ms: undefined }));
    // The store retries the first event after the cancel was applied.
    const retry = await deliver(event({ id: 'evt_trial', type: 'TRIAL_STARTED', event_at_ms: clock - DAY, expires_at_ms: clock + 6 * DAY }));
    expect(retry.body.outcome).toBe('duplicate');
    expect(retry.status).toBe(200); // 200, so the store stops retrying
    expect(repo.events.size).toBe(2);
    expect((await me()).entitlement.will_renew).toBe(false); // the cancel was not undone
  });

  it('logs but ignores an event that is older than the last one applied', async () => {
    clock += 10 * DAY;
    await deliver(event({ id: 'evt_new' }));
    const late = await deliver(event({ id: 'evt_old', type: 'EXPIRATION', event_at_ms: clock - DAY, expires_at_ms: undefined }));
    expect(late.body.outcome).toBe('stale');
    const state = await me();
    expect(state.entitlement.status).toBe('active');
    expect(state.entitlement.access).toBe(true);
    expect(state.events.map((e: any) => [e.id, e.outcome])).toEqual([['evt_old', 'stale'], ['evt_new', 'applied']]);
  });

  it('a refund locks the paid plants again', async () => {
    await deliver(event());
    clock += DAY;
    await deliver(event({ id: 'evt_refund', type: 'REFUND', event_at_ms: clock, expires_at_ms: undefined }));
    const state = await me();
    expect(state.entitlement.status).toBe('refunded');
    expect(state.plants.filter((p: any) => p.locked)).toHaveLength(5);
  });

  it('access ends by the clock when no expiry event ever arrives', async () => {
    await deliver(event({ type: 'TRIAL_STARTED', expires_at_ms: clock + 7 * DAY }));
    clock += 8 * DAY;
    expect((await me()).entitlement.access).toBe(false);
  });
});

describe('store simulator (the demo buttons)', () => {
  it('walks a full life: trial, renew, duplicate, late event, cancel, refund', async () => {
    expect((await sim('start_trial')).entitlement.status).toBe('trialing');
    clock += 7 * DAY;
    expect((await sim('renew')).entitlement.status).toBe('active');
    expect((await sim('duplicate_last')).delivery.outcome).toBe('duplicate');
    const late = await sim('late_old_event');
    expect(late.delivery.outcome).toBe('stale');
    expect(late.entitlement.access).toBe(true);
    clock += DAY;
    const cancelled = await sim('cancel');
    expect(cancelled.entitlement.will_renew).toBe(false);
    expect(cancelled.entitlement.access).toBe(true);
    clock += DAY;
    expect((await sim('refund')).entitlement.access).toBe(false);
  });

  it('refuses bad input', async () => {
    const res = await app.request('/api/sim', { method: 'POST', body: JSON.stringify({ user: 'x', action: 'renew' }) });
    expect(res.status).toBe(400);
    const res2 = await app.request('/api/sim', { method: 'POST', body: JSON.stringify({ user: USER, action: 'free_forever' }) });
    expect(res2.status).toBe(400);
  });
});

import { describe, expect, it } from 'vitest';
import { applyEvent, hasAccess, isStoreEvent, NO_ENTITLEMENT, type Entitlement, type StoreEvent } from '../src/entitlement';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1);
const ev = (over: Partial<StoreEvent>): StoreEvent => ({
  id: 'evt_1', type: 'TRIAL_STARTED', app_user_id: 'user-0001', product_id: 'plus_monthly', event_at_ms: T0, ...over,
});
const run = (events: StoreEvent[], start: Entitlement = NO_ENTITLEMENT) =>
  events.reduce((e, x) => applyEvent(e, x).entitlement, start);

describe('subscription rules', () => {
  it('a new user has no access', () => {
    expect(hasAccess(NO_ENTITLEMENT, T0)).toBe(false);
  });

  it('a trial gives access until it ends, and not a millisecond longer', () => {
    const e = run([ev({ expires_at_ms: T0 + 7 * DAY })]);
    expect(e.status).toBe('trialing');
    expect(hasAccess(e, T0 + 7 * DAY - 1)).toBe(true);
    expect(hasAccess(e, T0 + 7 * DAY)).toBe(false);
  });

  it('a renewal turns the trial into a paid period', () => {
    const e = run([
      ev({ expires_at_ms: T0 + 7 * DAY }),
      ev({ id: 'evt_2', type: 'RENEWAL', event_at_ms: T0 + 7 * DAY, expires_at_ms: T0 + 37 * DAY }),
    ]);
    expect(e.status).toBe('active');
    expect(e.will_renew).toBe(true);
    expect(hasAccess(e, T0 + 30 * DAY)).toBe(true);
  });

  it('cancelling keeps access until the paid period ends', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'CANCELLATION', event_at_ms: T0 + 3 * DAY }),
    ]);
    expect(e.will_renew).toBe(false);
    expect(e.status).toBe('active');
    expect(hasAccess(e, T0 + 29 * DAY)).toBe(true);
    expect(hasAccess(e, T0 + 30 * DAY)).toBe(false);
  });

  it('a failed card gives a grace period instead of locking a paying user out', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'BILLING_ISSUE', event_at_ms: T0 + 30 * DAY, expires_at_ms: T0 + 46 * DAY }),
    ]);
    expect(e.status).toBe('grace');
    expect(hasAccess(e, T0 + 40 * DAY)).toBe(true);
    expect(hasAccess(e, T0 + 46 * DAY)).toBe(false);
  });

  it('a recovered payment after a billing issue goes back to active', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'BILLING_ISSUE', event_at_ms: T0 + 30 * DAY, expires_at_ms: T0 + 46 * DAY }),
      ev({ id: 'evt_3', type: 'RENEWAL', event_at_ms: T0 + 33 * DAY, expires_at_ms: T0 + 60 * DAY }),
    ]);
    expect(e.status).toBe('active');
    expect(hasAccess(e, T0 + 50 * DAY)).toBe(true);
  });

  it('expiry ends access at once', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'EXPIRATION', event_at_ms: T0 + 30 * DAY }),
    ]);
    expect(e.status).toBe('expired');
    expect(hasAccess(e, T0 + 30 * DAY)).toBe(false);
  });

  it('a refund ends access now, even with 29 paid days left', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'REFUND', event_at_ms: T0 + DAY }),
    ]);
    expect(e.status).toBe('refunded');
    expect(hasAccess(e, T0 + DAY)).toBe(false);
  });

  it('an older event that arrives late does not undo a newer one', () => {
    const paid = run([ev({ type: 'RENEWAL', event_at_ms: T0 + 10 * DAY, expires_at_ms: T0 + 40 * DAY })]);
    const late = applyEvent(paid, ev({ id: 'evt_old', type: 'EXPIRATION', event_at_ms: T0 + 9 * DAY }));
    expect(late.outcome).toBe('stale');
    expect(late.entitlement).toEqual(paid);
    expect(hasAccess(late.entitlement, T0 + 11 * DAY)).toBe(true);
  });

  it('a lapsed user can subscribe again', () => {
    const e = run([
      ev({ type: 'RENEWAL', expires_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_2', type: 'EXPIRATION', event_at_ms: T0 + 30 * DAY }),
      ev({ id: 'evt_3', type: 'RENEWAL', product_id: 'plus_yearly', event_at_ms: T0 + 60 * DAY, expires_at_ms: T0 + 425 * DAY }),
    ]);
    expect(e.status).toBe('active');
    expect(e.product_id).toBe('plus_yearly');
  });

  it('rejects payloads that are not store events', () => {
    expect(isStoreEvent(ev({}))).toBe(true);
    expect(isStoreEvent({ ...ev({}), type: 'FREE_FOREVER' })).toBe(false);
    expect(isStoreEvent({ ...ev({}), app_user_id: "x'; DROP TABLE" })).toBe(false);
    expect(isStoreEvent({ ...ev({}), event_at_ms: 'yesterday' })).toBe(false);
    expect(isStoreEvent(null)).toBe(false);
  });
});

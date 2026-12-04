// The subscription rules, as one pure function. No database, no network, no clock:
// that is what makes every rule below testable in a millisecond.

export const EVENT_TYPES = [
  'TRIAL_STARTED',
  'RENEWAL',
  'CANCELLATION',
  'BILLING_ISSUE',
  'EXPIRATION',
  'REFUND',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const PRODUCTS = ['plus_monthly', 'plus_yearly'] as const;
export type ProductId = (typeof PRODUCTS)[number];

/** What the store (App Store, Google Play, or a service in front of them) sends us. */
export interface StoreEvent {
  id: string;
  type: EventType;
  app_user_id: string;
  product_id: ProductId;
  /** When the event happened at the store, not when it reached us. */
  event_at_ms: number;
  /** End of the paid period, trial or grace period this event grants. */
  expires_at_ms?: number;
}

export type Status = 'none' | 'trialing' | 'active' | 'grace' | 'expired' | 'refunded';

export interface Entitlement {
  status: Status;
  product_id: ProductId | null;
  expires_at_ms: number;
  will_renew: boolean;
  last_event_at_ms: number;
}

export const NO_ENTITLEMENT: Entitlement = {
  status: 'none',
  product_id: null,
  expires_at_ms: 0,
  will_renew: false,
  last_event_at_ms: 0,
};

export type ApplyOutcome = 'applied' | 'stale';

/**
 * Apply one store event to the current entitlement.
 *
 * Stores retry and do not promise order. An event that happened before the last one
 * we applied is "stale": it is kept in the log but must not change what the user has.
 * Without this rule, a late "billing issue" can lock out a customer who already paid.
 */
export function applyEvent(
  current: Entitlement,
  event: StoreEvent,
): { entitlement: Entitlement; outcome: ApplyOutcome } {
  if (event.event_at_ms < current.last_event_at_ms) {
    return { entitlement: current, outcome: 'stale' };
  }
  const base = { ...current, product_id: event.product_id, last_event_at_ms: event.event_at_ms };
  const expires = event.expires_at_ms ?? current.expires_at_ms;

  switch (event.type) {
    case 'TRIAL_STARTED':
      return done({ ...base, status: 'trialing', expires_at_ms: expires, will_renew: true });
    case 'RENEWAL':
      return done({ ...base, status: 'active', expires_at_ms: expires, will_renew: true });
    case 'CANCELLATION':
      // Auto-renew is off, but they paid for the period: access stays until it ends.
      return done({ ...base, will_renew: false });
    case 'BILLING_ISSUE':
      // The card failed. Keep access for the grace period while the store retries.
      return done({ ...base, status: 'grace', expires_at_ms: expires, will_renew: true });
    case 'EXPIRATION':
      return done({ ...base, status: 'expired', expires_at_ms: event.event_at_ms, will_renew: false });
    case 'REFUND':
      // Money went back: access ends now, whatever the period said.
      return done({ ...base, status: 'refunded', expires_at_ms: event.event_at_ms, will_renew: false });
  }
}

function done(entitlement: Entitlement) {
  return { entitlement, outcome: 'applied' as const };
}

/** The only question the rest of the app asks. */
export function hasAccess(e: Entitlement, now_ms: number): boolean {
  return (e.status === 'trialing' || e.status === 'active' || e.status === 'grace') && e.expires_at_ms > now_ms;
}

export function isStoreEvent(x: unknown): x is StoreEvent {
  if (typeof x !== 'object' || x === null) return false;
  const e = x as Record<string, unknown>;
  return (
    typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 80 &&
    typeof e.app_user_id === 'string' && /^[a-z0-9-]{8,40}$/.test(e.app_user_id) &&
    typeof e.type === 'string' && (EVENT_TYPES as readonly string[]).includes(e.type) &&
    typeof e.product_id === 'string' && (PRODUCTS as readonly string[]).includes(e.product_id) &&
    typeof e.event_at_ms === 'number' && Number.isFinite(e.event_at_ms) &&
    (e.expires_at_ms === undefined || (typeof e.expires_at_ms === 'number' && Number.isFinite(e.expires_at_ms)))
  );
}

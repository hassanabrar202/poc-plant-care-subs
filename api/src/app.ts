import { Hono } from 'hono';
import {
  applyEvent, hasAccess, isStoreEvent, PRODUCTS, type Entitlement, type EventType, type ProductId, type StoreEvent,
} from './entitlement';
import { FREE_LIMIT, PLANTS } from './plants';
import type { Repo } from './repo';
import { sign, verify } from './signature';

export interface Deps {
  repo: Repo;
  webhookSecret: string;
  now: () => number;
}

const DAY = 86_400_000;
const USER_RE = /^[a-z0-9-]{8,40}$/;
const MAX_EVENTS_PER_USER = 150; // keeps a shared demo link from filling the database

export type Delivery =
  | { status: 200; outcome: 'applied' | 'stale' | 'duplicate' }
  | { status: 400 | 401; outcome: 'rejected'; error: string };

/**
 * The webhook receiver. Order matters:
 * 1. check the signature on the raw body, 2. validate, 3. store the event id (a retry stops here),
 * 4. apply the rules, 5. save with a guard so an older event can never overwrite a newer one.
 */
export async function receiveStoreEvent(deps: Deps, rawBody: string, signature: string | undefined | null): Promise<Delivery> {
  if (!(await verify(deps.webhookSecret, rawBody, signature))) {
    return { status: 401, outcome: 'rejected', error: 'bad signature' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { status: 400, outcome: 'rejected', error: 'body is not JSON' };
  }
  if (!isStoreEvent(parsed)) return { status: 400, outcome: 'rejected', error: 'not a store event' };
  const event = parsed;

  const isNew = await deps.repo.recordEvent(event, rawBody, deps.now());
  if (!isNew) return { status: 200, outcome: 'duplicate' }; // 200 so the store stops retrying

  const current = await deps.repo.getEntitlement(event.app_user_id);
  const { entitlement, outcome } = applyEvent(current, event);
  if (outcome === 'stale') {
    await deps.repo.setOutcome(event.id, 'stale');
    return { status: 200, outcome: 'stale' };
  }
  const saved = await deps.repo.saveEntitlement(event.app_user_id, entitlement, deps.now());
  const final = saved ? 'applied' : 'stale';
  await deps.repo.setOutcome(event.id, final);
  return { status: 200, outcome: final };
}

function view(e: Entitlement, now: number) {
  return { ...e, access: hasAccess(e, now) };
}

type SimAction = 'start_trial' | 'renew' | 'cancel' | 'billing_issue' | 'expire' | 'refund' | 'duplicate_last' | 'late_old_event';
const SIM_ACTIONS: SimAction[] = ['start_trial', 'renew', 'cancel', 'billing_issue', 'expire', 'refund', 'duplicate_last', 'late_old_event'];

export function createApp(getDeps: (env: any) => Deps) {
  const app = new Hono<{ Bindings: any }>();

  app.get('/api/health', (c) => c.json({ ok: true, time: new Date(getDeps(c.env).now()).toISOString() }));

  // What the app asks on every launch: what does this user have, and what may they see?
  app.get('/api/me', async (c) => {
    const deps = getDeps(c.env);
    const user = c.req.query('user') ?? '';
    if (!USER_RE.test(user)) return c.json({ error: 'user must be 8 to 40 chars of a-z, 0-9 or -' }, 400);
    const now = deps.now();
    const ent = await deps.repo.getEntitlement(user);
    const access = hasAccess(ent, now);
    // The server decides what is unlocked. The app never trusts a local "isPremium" flag.
    const plants = PLANTS.map((p, i) => {
      const locked = !access && i >= FREE_LIMIT;
      return locked ? { id: p.id, name: p.name, where: p.where, plus: p.plus, locked: true as const } : { ...p, locked: false as const };
    });
    const events = (await deps.repo.listEvents(user, 30)).map(({ raw, ...e }) => e);
    return c.json({ user, now_ms: now, entitlement: view(ent, now), plants, events });
  });

  // The real endpoint a store (or RevenueCat and friends) would call.
  app.post('/api/webhooks/store', async (c) => {
    const deps = getDeps(c.env);
    const raw = await c.req.text();
    const d = await receiveStoreEvent(deps, raw, c.req.header('x-store-signature'));
    return c.json(d, d.status);
  });

  // Demo only: plays the store. Builds an event, signs it with the shared secret and
  // delivers it through the same receiver as the real webhook, so nothing is faked past this line.
  app.post('/api/sim', async (c) => {
    const deps = getDeps(c.env);
    const body = (await c.req.json().catch(() => null)) as { user?: string; action?: SimAction; product?: ProductId } | null;
    const user = body?.user ?? '';
    const action = body?.action;
    if (!USER_RE.test(user)) return c.json({ error: 'bad user' }, 400);
    if (!action || !SIM_ACTIONS.includes(action)) return c.json({ error: `action must be one of ${SIM_ACTIONS.join(', ')}` }, 400);
    if ((await deps.repo.countEvents(user)) >= MAX_EVENTS_PER_USER) {
      return c.json({ error: 'demo limit reached for this session, press reset' }, 429);
    }

    const now = deps.now();
    const ent = await deps.repo.getEntitlement(user);
    const product: ProductId = body?.product && PRODUCTS.includes(body.product) ? body.product : ent.product_id ?? 'plus_monthly';
    const period = product === 'plus_yearly' ? 365 * DAY : 30 * DAY;
    const at = Math.max(now, ent.last_event_at_ms + 1);
    const id = () => `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const mk = (type: EventType, extra: Partial<StoreEvent> = {}): StoreEvent => ({
      id: id(), type, app_user_id: user, product_id: product, event_at_ms: at, ...extra,
    });

    let raw: string;
    let note = '';
    switch (action) {
      case 'start_trial': raw = JSON.stringify(mk('TRIAL_STARTED', { expires_at_ms: at + 7 * DAY })); break;
      case 'renew': raw = JSON.stringify(mk('RENEWAL', { expires_at_ms: at + period })); break;
      case 'cancel': raw = JSON.stringify(mk('CANCELLATION')); break;
      case 'billing_issue': raw = JSON.stringify(mk('BILLING_ISSUE', { expires_at_ms: at + 16 * DAY })); break;
      case 'expire': raw = JSON.stringify(mk('EXPIRATION')); break;
      case 'refund': raw = JSON.stringify(mk('REFUND')); break;
      case 'duplicate_last': {
        const last = (await deps.repo.listEvents(user, 1))[0];
        if (!last) return c.json({ error: 'no event to resend yet, start a trial first' }, 409);
        raw = last.raw; // byte-for-byte the same delivery, as a store retry would be
        note = 'The store resent an event we already have.';
        break;
      }
      case 'late_old_event': {
        if (ent.last_event_at_ms === 0) return c.json({ error: 'nothing to be late for yet, start a trial first' }, 409);
        raw = JSON.stringify(mk('EXPIRATION', { event_at_ms: ent.last_event_at_ms - 60_000 }));
        note = 'An "expired" event from one minute before the last event, delivered late.';
        break;
      }
    }

    const signature = await sign(deps.webhookSecret, raw);
    const delivery = await receiveStoreEvent(deps, raw, signature);
    const after = await deps.repo.getEntitlement(user);
    return c.json({ sent: JSON.parse(raw), note, delivery, entitlement: view(after, deps.now()) });
  });

  app.post('/api/reset', async (c) => {
    const deps = getDeps(c.env);
    const body = (await c.req.json().catch(() => null)) as { user?: string } | null;
    const user = body?.user ?? '';
    if (!USER_RE.test(user)) return c.json({ error: 'bad user' }, 400);
    await deps.repo.reset(user);
    return c.json({ ok: true });
  });

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));
  return app;
}

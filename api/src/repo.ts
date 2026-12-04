import { type Entitlement, NO_ENTITLEMENT, type ProductId, type Status, type StoreEvent } from './entitlement';

export type Outcome = 'received' | 'applied' | 'stale';

export interface EventRow {
  id: string;
  type: string;
  product_id: string;
  event_at_ms: number;
  expires_at_ms: number | null;
  received_at_ms: number;
  outcome: Outcome;
  raw: string;
}

/** Storage behind the webhook. D1 in production, a Map in the tests. */
export interface Repo {
  /** Stores the event. Returns false when this event id was already stored (a retry). */
  recordEvent(event: StoreEvent, raw: string, received_at_ms: number): Promise<boolean>;
  setOutcome(eventId: string, outcome: Outcome): Promise<void>;
  getEntitlement(userId: string): Promise<Entitlement>;
  /** Saves only if nothing newer was saved in the meantime. Returns false if it lost that race. */
  saveEntitlement(userId: string, e: Entitlement, now_ms: number): Promise<boolean>;
  listEvents(userId: string, limit: number): Promise<EventRow[]>;
  countEvents(userId: string): Promise<number>;
  reset(userId: string): Promise<void>;
}

export class D1Repo implements Repo {
  constructor(private db: D1Database) {}

  async recordEvent(event: StoreEvent, raw: string, received_at_ms: number) {
    const r = await this.db
      .prepare(
        `INSERT OR IGNORE INTO store_events (id, user_id, type, product_id, event_at_ms, expires_at_ms, received_at_ms, raw)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(event.id, event.app_user_id, event.type, event.product_id, event.event_at_ms, event.expires_at_ms ?? null, received_at_ms, raw)
      .run();
    return r.meta.changes === 1;
  }

  async setOutcome(eventId: string, outcome: Outcome) {
    await this.db.prepare(`UPDATE store_events SET outcome = ? WHERE id = ?`).bind(outcome, eventId).run();
  }

  async getEntitlement(userId: string): Promise<Entitlement> {
    const row = await this.db
      .prepare(`SELECT status, product_id, expires_at_ms, will_renew, last_event_at_ms FROM entitlements WHERE user_id = ?`)
      .bind(userId)
      .first<{ status: Status; product_id: ProductId | null; expires_at_ms: number; will_renew: number; last_event_at_ms: number }>();
    if (!row) return NO_ENTITLEMENT;
    return { ...row, will_renew: row.will_renew === 1 };
  }

  async saveEntitlement(userId: string, e: Entitlement, now_ms: number) {
    // The WHERE on the upsert is the guard against two events racing each other.
    const r = await this.db
      .prepare(
        `INSERT INTO entitlements (user_id, status, product_id, expires_at_ms, will_renew, last_event_at_ms, updated_at_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (user_id) DO UPDATE SET
           status = excluded.status, product_id = excluded.product_id, expires_at_ms = excluded.expires_at_ms,
           will_renew = excluded.will_renew, last_event_at_ms = excluded.last_event_at_ms, updated_at_ms = excluded.updated_at_ms
         WHERE entitlements.last_event_at_ms <= excluded.last_event_at_ms`,
      )
      .bind(userId, e.status, e.product_id, e.expires_at_ms, e.will_renew ? 1 : 0, e.last_event_at_ms, now_ms)
      .run();
    return r.meta.changes === 1;
  }

  async listEvents(userId: string, limit: number) {
    const r = await this.db
      .prepare(
        `SELECT id, type, product_id, event_at_ms, expires_at_ms, received_at_ms, outcome, raw
         FROM store_events WHERE user_id = ? ORDER BY received_at_ms DESC, rowid DESC LIMIT ?`,
      )
      .bind(userId, limit)
      .all<EventRow>();
    return r.results;
  }

  async countEvents(userId: string) {
    const r = await this.db.prepare(`SELECT COUNT(*) AS n FROM store_events WHERE user_id = ?`).bind(userId).first<{ n: number }>();
    return r?.n ?? 0;
  }

  async reset(userId: string) {
    await this.db.batch([
      this.db.prepare(`DELETE FROM store_events WHERE user_id = ?`).bind(userId),
      this.db.prepare(`DELETE FROM entitlements WHERE user_id = ?`).bind(userId),
    ]);
  }
}

export class MemoryRepo implements Repo {
  events = new Map<string, EventRow & { user_id: string; seq: number }>();
  entitlements = new Map<string, Entitlement>();
  private seq = 0;

  async recordEvent(event: StoreEvent, raw: string, received_at_ms: number) {
    if (this.events.has(event.id)) return false;
    this.events.set(event.id, {
      id: event.id, user_id: event.app_user_id, type: event.type, product_id: event.product_id,
      event_at_ms: event.event_at_ms, expires_at_ms: event.expires_at_ms ?? null,
      received_at_ms, outcome: 'received', raw, seq: this.seq++,
    });
    return true;
  }
  async setOutcome(eventId: string, outcome: Outcome) {
    const e = this.events.get(eventId);
    if (e) e.outcome = outcome;
  }
  async getEntitlement(userId: string) {
    return this.entitlements.get(userId) ?? NO_ENTITLEMENT;
  }
  async saveEntitlement(userId: string, e: Entitlement) {
    const cur = this.entitlements.get(userId);
    if (cur && cur.last_event_at_ms > e.last_event_at_ms) return false;
    this.entitlements.set(userId, e);
    return true;
  }
  async listEvents(userId: string, limit: number) {
    return [...this.events.values()]
      .filter((e) => e.user_id === userId)
      .sort((a, b) => b.received_at_ms - a.received_at_ms || b.seq - a.seq)
      .slice(0, limit);
  }
  async countEvents(userId: string) {
    return [...this.events.values()].filter((e) => e.user_id === userId).length;
  }
  async reset(userId: string) {
    for (const [id, e] of this.events) if (e.user_id === userId) this.events.delete(id);
    this.entitlements.delete(userId);
  }
}

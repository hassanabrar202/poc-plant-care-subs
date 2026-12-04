import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// On the web the app is served by the same Worker as the API. On a phone (Expo Go) it calls the live API.
const BASE = Platform.OS === 'web' ? '' : process.env.EXPO_PUBLIC_API_URL ?? 'https://plant-care-subs.hassanabrar.com';

export type Status = 'none' | 'trialing' | 'active' | 'grace' | 'expired' | 'refunded';
export interface Entitlement {
  status: Status;
  product_id: 'plus_monthly' | 'plus_yearly' | null;
  expires_at_ms: number;
  will_renew: boolean;
  last_event_at_ms: number;
  access: boolean;
}
export interface Plant { id: string; name: string; where: string; plus: boolean; locked: boolean; job?: string; due?: string }
export interface EventRow { id: string; type: string; product_id: string; event_at_ms: number; received_at_ms: number; outcome: 'received' | 'applied' | 'stale' }
export interface Me { user: string; now_ms: number; entitlement: Entitlement; plants: Plant[]; events: EventRow[] }
export interface SimResult {
  sent: { id: string; type: string };
  note: string;
  delivery: { status: number; outcome: 'applied' | 'stale' | 'duplicate' | 'rejected' };
  entitlement: Entitlement;
  error?: string;
}
export type SimAction = 'start_trial' | 'renew' | 'cancel' | 'billing_issue' | 'expire' | 'refund' | 'duplicate_last' | 'late_old_event';

export async function deviceId(): Promise<string> {
  const KEY = 'demo_device_id';
  let id = await AsyncStorage.getItem(KEY);
  if (!id) {
    id = 'demo-' + Array.from({ length: 14 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
    await AsyncStorage.setItem(KEY, id);
  }
  return id;
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json();
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

export const getMe = async (user: string) => json<Me>(await fetch(`${BASE}/api/me?user=${user}`));
export const sim = async (user: string, action: SimAction, product?: string) =>
  json<SimResult>(await fetch(`${BASE}/api/sim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, action, product }) }));
export const reset = async (user: string) =>
  json<{ ok: boolean }>(await fetch(`${BASE}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user }) }));

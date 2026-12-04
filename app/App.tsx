import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { deviceId, getMe, reset, sim, type Entitlement, type Me, type SimAction, type SimResult } from './src/api';

const C = { bg: '#F6F3EA', card: '#FFFFFF', ink: '#1F2A1F', soft: '#5E6B5E', green: '#2F6B3F', greenSoft: '#E3EFE2', line: '#E3DECF', amber: '#B7791F', amberSoft: '#FBF0D9', red: '#B23B3B', redSoft: '#F8E1E1', grey: '#EEEAE0' };
const ONLINE_UNTIL = '18 Dec 2026';
const REPO = 'https://github.com/hassanabrar202/poc-plant-care-subs';

const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function statusLine(e: Entitlement): { title: string; sub: string; tone: 'green' | 'amber' | 'red' | 'grey' } {
  const plan = e.product_id === 'plus_yearly' ? 'yearly' : 'monthly';
  switch (e.status) {
    case 'trialing':
      return e.access
        ? { title: 'Plus, free trial', sub: e.will_renew ? `First payment on ${day(e.expires_at_ms)} (${plan})` : `Cancelled. Access until ${day(e.expires_at_ms)}`, tone: 'green' }
        : { title: 'Trial ended', sub: 'No access', tone: 'grey' };
    case 'active':
      return e.access
        ? { title: 'Plus', sub: e.will_renew ? `Renews on ${day(e.expires_at_ms)} (${plan})` : `Cancelled. Access until ${day(e.expires_at_ms)}`, tone: 'green' }
        : { title: 'Plus ended', sub: 'No access', tone: 'grey' };
    case 'grace':
      return { title: 'Plus, payment problem', sub: `Card failed. Access kept until ${day(e.expires_at_ms)} while the store retries`, tone: 'amber' };
    case 'expired':
      return { title: 'Free plan', sub: 'Plus expired', tone: 'grey' };
    case 'refunded':
      return { title: 'Free plan', sub: 'Refunded. Access ended at once', tone: 'red' };
    default:
      return { title: 'Free plan', sub: '3 plants. No subscription yet', tone: 'grey' };
  }
}

const OUTCOME: Record<string, { label: string; bg: string; fg: string; why: string }> = {
  applied: { label: 'applied', bg: C.greenSoft, fg: C.green, why: 'Signature checked, stored, rules applied.' },
  duplicate: { label: 'duplicate, ignored', bg: C.amberSoft, fg: C.amber, why: 'Same event id as one we already stored. Answered 200 so the store stops retrying. Nothing changed.' },
  stale: { label: 'late, ignored', bg: C.amberSoft, fg: C.amber, why: 'It happened before the last event we applied. Logged, but it did not change the plan.' },
  rejected: { label: 'rejected', bg: C.redSoft, fg: C.red, why: 'Bad signature or bad body.' },
  received: { label: 'received', bg: C.grey, fg: C.soft, why: '' },
};

export default function App() {
  const [user, setUser] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<'week' | 'sub'>(() =>
    // On the web, /?tab=sub opens straight on the subscription screen.
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location.search.includes('tab=sub') ? 'sub' : 'week',
  );
  const [paywall, setPaywall] = useState(false);
  const [product, setProduct] = useState<'plus_yearly' | 'plus_monthly'>('plus_yearly');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<SimResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (u: string) => {
    try { setMe(await getMe(u)); setError(null); } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => { deviceId().then((u) => { setUser(u); load(u); }); }, [load]);

  const act = async (action: SimAction, p?: string) => {
    if (!user || busy) return;
    setBusy(true);
    try { setLast(await sim(user, action, p)); setError(null); } catch (e) { setError((e as Error).message); }
    await load(user);
    setBusy(false);
  };

  const startTrial = async () => { await act('start_trial', product); setPaywall(false); setTab('sub'); };
  const doReset = async () => { if (!user) return; setBusy(true); await reset(user); setLast(null); await load(user); setBusy(false); };

  if (!me) {
    return (
      <SafeAreaView style={[s.page, { justifyContent: 'center', alignItems: 'center' }]}>
        {error ? <Text style={{ color: C.red }}>Could not load: {error}</Text> : <ActivityIndicator color={C.green} />}
      </SafeAreaView>
    );
  }
  const st = statusLine(me.entitlement);
  const tone = { green: [C.greenSoft, C.green], amber: [C.amberSoft, C.amber], red: [C.redSoft, C.red], grey: [C.grey, C.soft] }[st.tone] as [string, string];

  return (
    <SafeAreaView style={s.page}>
      <StatusBar style="dark" />
      <View style={s.phone}>
        <View style={s.header}>
          <Text style={s.brand}>Potting Shed</Text>
          <Pressable onPress={() => setTab('sub')} style={[s.pill, { backgroundColor: tone[0] }]} accessibilityRole="button">
            <Text style={[s.pillText, { color: tone[1] }]}>{me.entitlement.access ? 'Plus' : 'Free'}</Text>
          </Pressable>
        </View>
        <View style={s.tabs}>
          {(['week', 'sub'] as const).map((t) => (
            <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabOn]} accessibilityRole="tab">
              <Text style={[s.tabText, tab === t && s.tabTextOn]}>{t === 'week' ? 'This week' : 'Subscription'}</Text>
            </Pressable>
          ))}
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
          {error && <Text style={s.error}>{error}</Text>}

          {tab === 'week' && (
            <>
              <Text style={s.h1}>Jobs for your garden</Text>
              <Text style={s.p}>{me.entitlement.access ? 'All 8 plants, with this week\'s jobs.' : 'Free plan: 3 plants. The other 5 are locked on the server, not just hidden in the app.'}</Text>
              {me.plants.map((p) => (
                <Pressable key={p.id} disabled={!p.locked} onPress={() => setPaywall(true)} style={[s.card, p.locked && { opacity: 0.75 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.plant}>{p.name}</Text>
                    <Text style={s.where}>{p.where}</Text>
                    {p.locked ? <Text style={s.locked}>Locked. Tap to see Plus</Text> : <Text style={s.job}>{p.job}</Text>}
                  </View>
                  <View style={[s.pill, { backgroundColor: p.locked ? C.grey : C.greenSoft }]}>
                    <Text style={[s.pillText, { color: p.locked ? C.soft : C.green }]}>{p.locked ? 'Plus' : p.due}</Text>
                  </View>
                </Pressable>
              ))}
              {!me.entitlement.access && <Btn label="See Plus" onPress={() => setPaywall(true)} />}
            </>
          )}

          {tab === 'sub' && (
            <>
              <View style={[s.status, { backgroundColor: tone[0], borderColor: tone[1] }]}>
                <Text style={[s.statusTitle, { color: tone[1] }]}>{st.title}</Text>
                <Text style={s.statusSub}>{st.sub}</Text>
              </View>

              <Text style={s.h2}>Play the store</Text>
              <Text style={s.p}>Each button sends a signed event to the same webhook a real store would call. No card, no real purchase.</Text>
              <View style={s.grid}>
                <Btn small label="Start free trial" onPress={() => act('start_trial', product)} disabled={busy} />
                <Btn small label="Payment taken (renew)" onPress={() => act('renew')} disabled={busy} />
                <Btn small label="User cancels" onPress={() => act('cancel')} disabled={busy} />
                <Btn small label="Card fails" onPress={() => act('billing_issue')} disabled={busy} />
                <Btn small label="Refund" onPress={() => act('refund')} disabled={busy} />
                <Btn small label="Expire" onPress={() => act('expire')} disabled={busy} />
              </View>

              <Text style={s.h2}>What breaks real apps</Text>
              <Text style={s.p}>Stores resend events and do not keep them in order. Try both, then check the plan above did not change.</Text>
              <View style={s.grid}>
                <Btn small alt label="Send the last event again" onPress={() => act('duplicate_last')} disabled={busy} />
                <Btn small alt label="Deliver an old event late" onPress={() => act('late_old_event')} disabled={busy} />
              </View>

              {last && (
                <View style={[s.result, { backgroundColor: OUTCOME[last.delivery.outcome]?.bg }]}>
                  <Text style={[s.resultTitle, { color: OUTCOME[last.delivery.outcome]?.fg }]}>
                    {last.sent.type}: {OUTCOME[last.delivery.outcome]?.label} (HTTP {last.delivery.status})
                  </Text>
                  <Text style={s.resultWhy}>{last.note ? last.note + ' ' : ''}{OUTCOME[last.delivery.outcome]?.why}</Text>
                </View>
              )}

              <Text style={s.h2}>Webhook log ({me.events.length})</Text>
              {me.events.length === 0 && <Text style={s.p}>Nothing yet. Start a free trial.</Text>}
              {me.events.map((e) => {
                const o = OUTCOME[e.outcome] ?? OUTCOME.received;
                return (
                  <View key={e.id} style={s.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.rowType}>{e.type}</Text>
                      <Text style={s.rowMeta}>happened {time(e.event_at_ms)} · arrived {time(e.received_at_ms)} · {e.id.slice(0, 12)}</Text>
                    </View>
                    <View style={[s.pill, { backgroundColor: o.bg }]}><Text style={[s.pillText, { color: o.fg }]}>{o.label}</Text></View>
                  </View>
                );
              })}
              <Pressable onPress={doReset} style={{ marginTop: 16 }}><Text style={s.link}>Reset this demo session</Text></Pressable>
            </>
          )}

          <View style={s.footer}>
            <Text style={s.footerText}>Concept by Hassan Abrar. Demo data. Online until {ONLINE_UNTIL}.</Text>
            <Pressable onPress={() => Linking.openURL(REPO)}><Text style={s.link}>Code and 21 tests on GitHub</Text></Pressable>
          </View>
        </ScrollView>

        {paywall && (
          <View style={s.overlay}>
            <View style={s.sheet}>
              <Text style={s.h1}>Potting Shed Plus</Text>
              <Text style={s.p}>Every plant in your garden, with the jobs that matter each week.</Text>
              {([['plus_yearly', 'Yearly', '£29.99 a year', '7 days free, then £2.50 a month'], ['plus_monthly', 'Monthly', '£3.99 a month', '7 days free']] as const).map(([id, name, price, sub]) => (
                <Pressable key={id} onPress={() => setProduct(id)} style={[s.option, product === id && s.optionOn]} accessibilityRole="radio">
                  <View style={{ flex: 1 }}>
                    <Text style={s.plant}>{name}</Text>
                    <Text style={s.where}>{sub}</Text>
                  </View>
                  <Text style={s.price}>{price}</Text>
                </Pressable>
              ))}
              <Btn label={busy ? 'Starting…' : 'Start 7-day free trial'} onPress={startTrial} disabled={busy} />
              <Text style={s.small}>Mock purchase with demo prices. No card and no store are involved; the button sends a signed test event to the webhook.</Text>
              <Pressable onPress={() => setPaywall(false)}><Text style={[s.link, { textAlign: 'center', marginTop: 8 }]}>Not now</Text></Pressable>
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function Btn({ label, onPress, small, alt, disabled }: { label: string; onPress: () => void; small?: boolean; alt?: boolean; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={({ pressed }) => [s.btn, small && s.btnSmall, alt && s.btnAlt, (pressed || disabled) && { opacity: 0.6 }]}>
      <Text style={[s.btnText, small && { fontSize: 14 }, alt && { color: C.amber }]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: Platform.OS === 'web' ? '#E9E4D6' : C.bg, alignItems: 'center' },
  phone: { flex: 1, width: '100%', maxWidth: 480, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  brand: { fontSize: 22, fontWeight: '700', color: C.green },
  tabs: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: C.grey, borderRadius: 10, padding: 3 },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  tabOn: { backgroundColor: C.card },
  tabText: { color: C.soft, fontWeight: '600' },
  tabTextOn: { color: C.ink },
  h1: { fontSize: 22, fontWeight: '700', color: C.ink, marginBottom: 4 },
  h2: { fontSize: 16, fontWeight: '700', color: C.ink, marginTop: 20, marginBottom: 2 },
  p: { color: C.soft, fontSize: 14, lineHeight: 20, marginBottom: 10 },
  small: { color: C.soft, fontSize: 12, lineHeight: 17, marginTop: 10, textAlign: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: C.line },
  plant: { fontSize: 16, fontWeight: '600', color: C.ink },
  where: { fontSize: 13, color: C.soft, marginTop: 1 },
  job: { fontSize: 14, color: C.ink, marginTop: 6 },
  locked: { fontSize: 14, color: C.soft, marginTop: 6, fontStyle: 'italic' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, marginLeft: 8 },
  pillText: { fontSize: 12, fontWeight: '700' },
  status: { borderRadius: 12, padding: 16, borderWidth: 1 },
  statusTitle: { fontSize: 20, fontWeight: '700' },
  statusSub: { color: C.ink, marginTop: 4, fontSize: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { backgroundColor: C.green, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', marginTop: 8 },
  btnSmall: { paddingVertical: 10, paddingHorizontal: 12, marginTop: 0 },
  btnAlt: { backgroundColor: C.amberSoft, borderWidth: 1, borderColor: C.amber },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  result: { borderRadius: 10, padding: 12, marginTop: 14 },
  resultTitle: { fontWeight: '700', fontSize: 14 },
  resultWhy: { color: C.ink, fontSize: 13, marginTop: 4, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  rowType: { fontWeight: '600', color: C.ink, fontSize: 14 },
  rowMeta: { color: C.soft, fontSize: 11, marginTop: 2 },
  link: { color: C.green, fontWeight: '600', textDecorationLine: 'underline', fontSize: 13 },
  error: { color: C.red, marginBottom: 8 },
  footer: { marginTop: 28, paddingTop: 14, borderTopWidth: 1, borderTopColor: C.line, gap: 4 },
  footerText: { color: C.soft, fontSize: 12 },
  overlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(31,42,31,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 28 },
  option: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 2, borderColor: C.line },
  optionOn: { borderColor: C.green },
  price: { fontWeight: '700', color: C.ink },
});

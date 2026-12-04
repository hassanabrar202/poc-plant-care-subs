#!/bin/bash
# Smoke test against a running copy: ./scripts/smoke.sh https://host  (uses 1.1.1.1 for DNS so a stale local cache does not matter)
set -u
B=${1:-http://localhost:8787}; H=$(echo "$B" | sed -E 's#https?://##; s#[:/].*##')
R=(); if [[ "$B" == https://* ]]; then IP=$(dig +short @1.1.1.1 "$H" | head -1); [ -n "$IP" ] && R=(--resolve "$H:443:$IP"); fi
c() { curl -s -m 20 "${R[@]}" "$@"; }
U=demo-smoke$(date +%s); fail=0
ok() { if [ "$2" = "$3" ]; then echo "ok   $1: $2"; else echo "FAIL $1: got '$2' want '$3'"; fail=1; fi; }
j() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)" 2>/dev/null; }
sim() { c -X POST "$B/api/sim" -H 'content-type: application/json' -d "{\"user\":\"$U\",\"action\":\"$1\"}"; }

ok "home status" "$(c -o /tmp/smoke-home.html -w '%{http_code}' "$B/")" 200
ok "home noindex header" "$(c -o /dev/null -D - "$B/" | grep -ci 'x-robots-tag: noindex')" 1
JS=$(grep -o '/_expo/static/js/web/[^"]*' /tmp/smoke-home.html | head -1)
ok "bundle status" "$(c -o /tmp/smoke.js -w '%{http_code}' "$B$JS")" 200
ok "bundle has footer" "$(grep -c 'Concept by Hassan Abrar. Demo data. Online until' /tmp/smoke.js | sed 's/[1-9][0-9]*/yes/')" yes
ok "robots.txt" "$(c "$B/robots.txt" | tr '\n' ' ')" "User-agent: * Disallow: / "
ok "health" "$(c "$B/api/health" | j "d['ok']")" True
ok "new user: no access, 5 locked, no job text on locked" "$(c "$B/api/me?user=$U" | j "(d['entitlement']['access'], sum(p['locked'] for p in d['plants']), any(p['locked'] and 'job' in p for p in d['plants']))")" "(False, 5, False)"
ok "start_trial" "$(sim start_trial | j "(d['delivery']['outcome'], d['entitlement']['status'], d['entitlement']['access'])")" "('applied', 'trialing', True)"
ok "plants unlocked" "$(c "$B/api/me?user=$U" | j "sum(p['locked'] for p in d['plants'])")" 0
ok "renew" "$(sim renew | j "(d['delivery']['outcome'], d['entitlement']['status'])")" "('applied', 'active')"
ok "duplicate ignored" "$(sim duplicate_last | j "(d['delivery']['status'], d['delivery']['outcome'], d['entitlement']['status'])")" "(200, 'duplicate', 'active')"
ok "late event ignored" "$(sim late_old_event | j "(d['delivery']['outcome'], d['entitlement']['status'], d['entitlement']['access'])")" "('stale', 'active', True)"
ok "cancel keeps access" "$(sim cancel | j "(d['entitlement']['will_renew'], d['entitlement']['access'])")" "(False, True)"
ok "card fails: grace" "$(sim billing_issue | j "(d['entitlement']['status'], d['entitlement']['access'])")" "('grace', True)"
ok "refund ends access" "$(sim refund | j "(d['entitlement']['status'], d['entitlement']['access'])")" "('refunded', False)"
ok "log" "$(c "$B/api/me?user=$U" | j "([e['outcome'] for e in d['events']].count('applied'), [e['outcome'] for e in d['events']].count('stale'), len(d['events']), sum(p['locked'] for p in d['plants']))")" "(5, 1, 6, 5)"
ok "unsigned webhook" "$(c -o /dev/null -w '%{http_code}' -X POST "$B/api/webhooks/store" -d '{"id":"x"}')" 401
ok "bad sim input" "$(c -o /dev/null -w '%{http_code}' -X POST "$B/api/sim" -d '{"user":"x","action":"renew"}')" 400
ok "unknown api route" "$(c -o /dev/null -w '%{http_code}' "$B/api/nope")" 404
ok "reset" "$(c -X POST "$B/api/reset" -H 'content-type: application/json' -d "{\"user\":\"$U\"}" | j "d['ok']")" True
ok "after reset" "$(c "$B/api/me?user=$U" | j "(d['entitlement']['status'], len(d['events']))")" "('none', 0)"
exit $fail

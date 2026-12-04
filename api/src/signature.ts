// HMAC-SHA256 over the raw request body. The store signs, we verify before we parse.
const enc = new TextEncoder();

async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function sign(secret: string, body: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
}

export async function verify(secret: string, body: string, signatureHex: string | undefined | null): Promise<boolean> {
  const sig = fromHex(signatureHex ?? '');
  if (!sig) return false;
  // subtle.verify compares in constant time.
  return crypto.subtle.verify('HMAC', await key(secret), sig, enc.encode(body));
}

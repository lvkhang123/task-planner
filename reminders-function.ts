// Task planner: reminder sender (Supabase Edge Function "reminders").
// GET  -> returns the Web Push public key the app needs to subscribe a device.
// POST -> sends every reminder that is due and not yet sent, as a push notification.
// pg_cron calls POST every minute; the app also calls it after "Send a test".
// Deploy with "Verify JWT" turned OFF. No secrets are needed: the push keys are
// generated on first use and kept in the private schema, which the API can't read.
import postgres from "npm:postgres@3.4.5";

const SUBJECT = "https://lvkhang123.github.io/task-planner/"; // replaced with the app's address at deploy time
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false });
const enc = new TextEncoder();
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const b64u = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s: string) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const cat = (...a: Uint8Array[]) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of a) { o.set(x, i); i += x.length; }
  return o;
};
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

// The server's own key pair for Web Push (VAPID), made once.
async function vapid() {
  let r = await sql`select public_key, private_jwk from private.vapid where id = 1`;
  if (!r.length) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    await sql`insert into private.vapid (id, public_key, private_jwk) values (1, ${b64u(pub)}, ${sql.json(jwk as any)}) on conflict (id) do nothing`;
    r = await sql`select public_key, private_jwk from private.vapid where id = 1`;
  }
  const jwk = typeof r[0].private_jwk === "string" ? JSON.parse(r[0].private_jwk) : r[0].private_jwk;
  return { pub: r[0].public_key as string, jwk: jwk as JsonWebKey };
}

// RFC 8292: a signed token that tells the push service who is sending.
async function vapidHeader(endpoint: string, v: { pub: string; jwk: JsonWebKey }) {
  const h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT })));
  const key = await crypto.subtle.importKey("jwk", { ...v.jwk, key_ops: ["sign"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(h + "." + p)));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${v.pub}`;
}

// RFC 8291: encrypt the message so only the subscribed device can read it.
export async function encrypt(keys: { p256dh: string; auth: string }, payload: Uint8Array) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(auth, shared);
  const ikm = await hmac(prkKey, cat(enc.encode("WebPush: info\0"), ua, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, cat(payload, new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub, ct);
}

async function push(sub: any, data: object, v: { pub: string; jwk: JsonWebKey }) {
  const body = await encrypt(sub.keys, enc.encode(JSON.stringify(data)));
  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(sub.endpoint, v),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    },
    body,
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const v = await vapid();
    if (req.method === "GET") return Response.json({ publicKey: v.pub }, { headers: cors });
    // Claim due reminders first, so two overlapping runs never send one twice.
    const due = await sql`
      update public.reminders set sent_at = now()
      where id in (
        select id from public.reminders
        where sent_at is null and fire_at <= now() and fire_at > now() - interval '1 day'
          -- wait for a device: a reminder isn't used up until there's somewhere to send it
          and exists (select 1 from public.push_subs p where p.user_id = reminders.user_id)
        order by fire_at limit 100 for update skip locked)
      returning id, user_id, task_id, title, body, fire_at`;
    let sent = 0, failed = 0;
    // Two devices can schedule the same reminder (e.g. the morning summary); send it once.
    const seen = new Set<string>();
    for (const r of due) {
      const key = `${r.user_id}|${r.task_id}|${new Date(r.fire_at).getTime()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const subs = await sql`select id, subscription from public.push_subs where user_id = ${r.user_id}`;
      for (const s of subs) {
        const sub = typeof s.subscription === "string" ? JSON.parse(s.subscription) : s.subscription;
        const res = await push(sub, { title: r.title, body: r.body, tag: "task-" + r.task_id }, v).catch(() => null);
        if (res && res.ok) sent++;
        else {
          failed++;
          if (res && (res.status === 404 || res.status === 410)) await sql`delete from public.push_subs where id = ${s.id}`;
        }
      }
    }
    await sql`delete from public.reminders where sent_at < now() - interval '30 days'`;
    return Response.json({ due: due.length, sent, failed }, { headers: cors });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500, headers: cors });
  }
});

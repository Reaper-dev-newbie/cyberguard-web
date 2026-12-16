// Bridge: HomeBrew Cafe webhooks -> CyberGuard activity log.
// Deploy as a Supabase Edge Function named "cafe-bridge" (see CAFE-SETUP.md).
// Secrets to set: CAFE_WEBHOOK_SECRET and CYBERGUARD_KEY (the cg_... key from create_integration_key).
// SUPABASE_URL and SUPABASE_ANON_KEY are provided automatically.

const SECRET = Deno.env.get("CAFE_WEBHOOK_SECRET") ?? "";
const CG_KEY = Deno.env.get("CYBERGUARD_KEY") ?? "";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const enc = new TextEncoder();

// Only these are recorded. Scope follows the paper: record activity, do not detect threats.
// Customer name and phone are never forwarded.
const RECORDED = new Set([
  "order.paid", "order.cancelled", "order.status_changed",
  "menu.updated", "business.updated", "webhook.test",
]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verify(raw: string, header: string): Promise<boolean> {
  const m = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(header);
  if (!m || !SECRET) return false;
  if (Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${m[1]}.${raw}`)));
  return safeEqual(sig, m[2]);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const raw = await req.text();
  if (!(await verify(raw, req.headers.get("x-homebrew-signature") ?? ""))) {
    return json({ error: "bad signature" }, 400);
  }

  const ev = JSON.parse(raw);
  if (!RECORDED.has(ev.type)) return json({ received: true, recorded: false });

  // Order number (HB-0001) is the label; order id is the reference.
  const order = ev.data?.order ?? {};
  const entity = String(order.number ?? "cafe").slice(0, 100);
  const entityId = String(order.id ?? ev.data?.id ?? ev.id).slice(0, 100);

  const res = await fetch(`${SB_URL}/rest/v1/rpc/integration_log_activity`, {
    method: "POST",
    headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}`, "content-type": "application/json" },
    body: JSON.stringify({ p_key: CG_KEY, p_action: ev.type, p_entity: entity, p_entity_id: entityId }),
  });

  // Non-2xx makes the cafe retry later.
  if (!res.ok) return json({ error: "cyberguard rejected event", detail: await res.text() }, 502);
  return json({ received: true, recorded: true });
});

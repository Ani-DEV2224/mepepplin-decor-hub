import "server-only";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { createAdminDatabaseClient } from "@/lib/supabase/admin";

export function validPushEndpoint(value: string): boolean {
  try {
    const u = new URL(value);
    const h = u.hostname;
    return u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash &&
      (h === "fcm.googleapis.com" || h === "updates.push.services.mozilla.com" ||
       h === "web.push.apple.com" || h.endsWith(".web.push.apple.com") ||
       h.endsWith(".notify.windows.com"));
  } catch { return false; }
}

function config() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject || !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) return null;
  const point = Buffer.from(publicKey, "base64url");
  const scalar = Buffer.from(privateKey, "base64url");
  if (point.length !== 65 || point[0] !== 4 || scalar.length !== 32) return null;
  const key = createPrivateKey({format: "jwk", key: {
    kty: "EC", crv: "P-256", x: point.subarray(1,33).toString("base64url"),
    y: point.subarray(33).toString("base64url"), d: scalar.toString("base64url"),
  }});
  const derived = createPublicKey(key).export({format: "jwk"});
  if (derived.x !== point.subarray(1,33).toString("base64url") ||
      derived.y !== point.subarray(33).toString("base64url")) return null;
  return {publicKey, subject, key};
}

export function getPushPublicKey() {
  try { return config()?.publicKey ?? null; } catch { return null; }
}

// RFC 8030 / RFC 8292: payload-free push; the service worker supplies
// the generic notification text. No customer data leaves our server.
export async function dispatchEnquiryPush() {
  try {
    const settings = config();
    const adminId = process.env.ADMIN_USER_ID;
    if (!settings || !adminId) return;
    const db = createAdminDatabaseClient();
    const {data, error} = await db.from("admin_push_subscriptions")
      .select("endpoint").eq("user_id", adminId).limit(100);
    if (error) throw error;
    const rows = data ?? [];
    for (let i = 0; i < rows.length; i += 10) {
      await Promise.allSettled(rows.slice(i, i + 10).map(async ({endpoint}) => {
        if (!validPushEndpoint(endpoint)) return;
        const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
        const unsigned = encode({typ: "JWT", alg: "ES256"}) + "." +
          encode({aud: new URL(endpoint).origin, exp: Math.floor(Date.now()/1000)+3600, sub: settings.subject});
        const signature = sign("sha256", Buffer.from(unsigned), {
          key: settings.key, dsaEncoding: "ieee-p1363"
        }).toString("base64url");
        try {
          const response = await fetch(endpoint, {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
            headers: { TTL: "300", Urgency: "high",
              Authorization: "vapid t=" + unsigned + "." + signature + ", k=" + settings.publicKey,
              "Content-Length": "0" }
          });
          if (response.status === 404 || response.status === 410) {
            await db.from("admin_push_subscriptions").delete()
              .eq("endpoint", endpoint).eq("user_id", adminId);
          } else if (!response.ok) {
            console.warn("Admin push provider rejected notification:", response.status);
          }
        } catch { console.warn("Admin push delivery request failed."); }
      }));
    }
  } catch { console.error("Admin enquiry push dispatch failed."); }
}

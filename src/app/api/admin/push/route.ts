import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdministrator, createAdminDatabaseClient } from "@/lib/supabase/admin";
import { getPushPublicKey, validPushEndpoint } from "@/lib/admin/push";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({endpoint:z.string().max(2048).refine(validPushEndpoint),
keys:z.object({p256dh:z.string().regex(/^[A-Za-z0-9_-]{87}$/),auth:z.string().regex(/^[A-Za-z0-9_-]{22}$/)})});
const reply = (data: object, status=200) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
function sameOrigin(req: NextRequest) {
  return req.headers.get("origin") === req.nextUrl.origin;
}
export async function GET() {
  if (!await getAdministrator()) return reply({error:"Unauthorized"},401);
  const publicKey = getPushPublicKey();
  return publicKey ? reply({publicKey}) : reply({error:"Push not configured"},503);
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return reply({error:"Forbidden"},403);
  const admin = await getAdministrator();
  if (!admin) return reply({error:"Unauthorized"},401);
  if (!getPushPublicKey()) return reply({error:"Push not configured"},503);
  const raw = await req.text();
  if (raw.length > 4096) return reply({error:"Too large"},413);
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return reply({error:"Invalid JSON"},400); }
  const parsed = schema.safeParse(data);
  if (!parsed.success) return reply({error:"Invalid subscription"},400);
  const {endpoint,keys} = parsed.data;
  const {error} = await createAdminDatabaseClient().from("admin_push_subscriptions")
    .upsert({endpoint,user_id:admin.id,p256dh:keys.p256dh,auth:keys.auth},{onConflict:"endpoint"});
  return error ? reply({error:"Registration failed"},500) : reply({ok:true});
}
export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return reply({error:"Forbidden"},403);
  const admin = await getAdministrator();
  if (!admin) return reply({error:"Unauthorized"},401);
  const raw = await req.text();
  if (raw.length > 4096) return reply({error:"Too large"},413);
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return reply({error:"Invalid JSON"},400); }
  const parsed = z.object({endpoint:z.string().max(2048).refine(validPushEndpoint)}).safeParse(data);
  if (!parsed.success) return reply({error:"Invalid endpoint"},400);
  const {error} = await createAdminDatabaseClient().from("admin_push_subscriptions")
    .delete().eq("endpoint",parsed.data.endpoint).eq("user_id",admin.id);
  return error ? reply({error:"Removal failed"},500) : reply({ok:true});
}

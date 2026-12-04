import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidSlug } from "@/lib/slug";
import { getConfiguredSiteUrl } from "@/lib/env";

const MAX_BODY_BYTES = 128 * 1024;

/** Limitador simples em memória (por instância). Barra abusos básicos. */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export function clientIp(request: Request): string {
  return (
    // Na Vercel, este cabeçalho é definido pela plataforma e não pode ser forjado pelo cliente.
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

export function jsonError(status: number, error: string, details?: unknown) {
  return NextResponse.json({ ok: false, error, ...(details ? { details } : {}) }, { status });
}

/** Lê o corpo JSON com limite de tamanho. */
export async function readJson(request: Request): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return { ok: false, response: jsonError(413, "Payload muito grande") };
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, response: jsonError(413, "Payload muito grande") };
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonError(400, "JSON inválido") };
  }
}

/** Endereço público do formulário (event_source_url da Conversions API). */
export function publicFormUrl(request: Request, slug: string): string {
  return `${getConfiguredSiteUrl() ?? new URL(request.url).origin}/f/${slug}`;
}

/** Busca um formulário publicado pelo slug (com a chave secreta, apenas no servidor). */
export async function findPublishedForm(slug: string) {
  if (!isValidSlug(slug)) return null;
  const db = createAdminClient();
  const { data, error } = await db
    .from("forms")
    .select("id, title, published_schema, meta_pixel_id, tracking_settings")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (error) throw error;
  return data;
}

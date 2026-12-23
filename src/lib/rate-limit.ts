import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashIp } from "@/lib/form-token";

const DB_TIMEOUT_MS = 1000;

/** Reserva em memória (por instância), usada quando o banco não responde. */
const buckets = new Map<string, { count: number; resetAt: number }>();

function memoryLimit(key: string, limit: number, windowMs: number): boolean {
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

/**
 * Limite global por IP, contado no Postgres. Devolve false quando estourou.
 * O IP vai como hash. Uma falha aqui nunca impede o visitante de responder:
 * o limite em memória assume.
 */
export async function rateLimit(scope: string, ip: string, limit: number, windowMs: number): Promise<boolean> {
  const key = `${scope}:${hashIp(ip)}`;
  let allowed: boolean;
  try {
    const { data, error } = await createAdminClient()
      .rpc("consume_rate_limit", { p_key: key, p_limit: limit, p_window_seconds: Math.ceil(windowMs / 1000) })
      .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (error) throw error;
    allowed = data === true;
  } catch (error) {
    console.error("[rate-limit] banco indisponível, usando memória", error);
    allowed = memoryLimit(key, limit, windowMs);
  }
  if (!allowed) console.warn("[rate-limit]", scope);
  return allowed;
}

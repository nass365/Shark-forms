import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database";

/**
 * Cliente com a chave secreta (service role). IGNORA RLS.
 * Uso restrito aos endpoints públicos de gravação (respostas e eventos),
 * sempre depois de validar a entrada. O import "server-only" impede que este
 * arquivo seja incluído no bundle do navegador.
 */
export function getSecretKey(): string | null {
  return (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim() || null;
}

export function createAdminClient() {
  const env = getPublicSupabaseEnv();
  const secret = getSecretKey();
  if (!env || !secret) {
    throw new Error("Supabase não configurado: defina SUPABASE_SECRET_KEY em .env.local");
  }
  return createClient<Database>(env.url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

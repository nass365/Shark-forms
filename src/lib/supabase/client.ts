import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database";

/** Cliente do navegador. Usa apenas a chave pública (publishable/anon). */
export function createClient() {
  const env = getPublicSupabaseEnv();
  if (!env) throw new Error("Supabase não configurado");
  return createBrowserClient<Database>(env.url, env.key);
}

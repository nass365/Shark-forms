import { normalizeSupabaseUrl } from "./env";

/**
 * Impede que uma prévia da Vercel use o banco de produção.
 * Chamado em next.config.ts: a falha acontece no build, antes de ir ao ar.
 */
export function assertPreviewIsolated(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV !== "preview") return;
  const production = normalizeSupabaseUrl(env.PRODUCTION_SUPABASE_URL);
  if (!production) {
    throw new Error("Prévia bloqueada: cadastre PRODUCTION_SUPABASE_URL no ambiente Preview da Vercel.");
  }
  if (normalizeSupabaseUrl(env.NEXT_PUBLIC_SUPABASE_URL) === production) {
    throw new Error("Prévia bloqueada: NEXT_PUBLIC_SUPABASE_URL aponta para o banco de produção. Use o projeto de homologação.");
  }
}

/**
 * Variáveis públicas (podem ir para o navegador).
 * NEXT_PUBLIC_* são embutidas no bundle em tempo de build, por isso cada uma
 * precisa ser referenciada literalmente.
 */
export function getPublicSupabaseEnv(): { url: string; key: string } | null {
  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  if (!url || !key) return null;
  return { url, key };
}

/**
 * Aceita a URL do projeto copiada com sufixos comuns ("/rest/v1/", "/auth/v1")
 * ou barra final e devolve só a origem (https://xxxx.supabase.co).
 */
export function normalizeSupabaseUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  return getPublicSupabaseEnv() !== null;
}

/** URL base usada nos links públicos. Sem configuração, o cliente usa window.location.origin. */
export function getConfiguredSiteUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SITE_URL;
  return url ? url.replace(/\/+$/, "") : null;
}

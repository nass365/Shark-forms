import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getPublicSupabaseEnv } from "@/lib/env";
import type { Database } from "@/types/database";

function requireEnv() {
  const env = getPublicSupabaseEnv();
  if (!env) {
    throw new Error(
      "Supabase não configurado: defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY em .env.local",
    );
  }
  return env;
}

/** Cliente com a sessão do usuário logado (cookies). Sujeito a RLS. */
export async function createClient() {
  // cookies() primeiro: marca a leitura como dinâmica antes de qualquer verificação.
  const cookieStore = await cookies();
  const { url, key } = requireEnv();

  return createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Chamado a partir de um Server Component: o proxy.ts já renova a sessão.
        }
      },
    },
  });
}

/**
 * Cliente anônimo, sem cookies. Usado pela página pública: enxerga somente
 * o que a política RLS de leitura pública permite.
 */
export function createAnonClient() {
  const { url, key } = requireEnv();
  return createSupabaseClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

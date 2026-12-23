import "server-only";
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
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
  // O cliente compara a validade da sessão com o relógio: isso não pode ser pré-renderizado.
  await io();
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

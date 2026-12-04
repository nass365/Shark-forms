import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type AdminSession = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: { id: string; email: string | null };
};

type AdminCheck =
  | { status: "ok"; session: AdminSession }
  | { status: "anonymous" }
  | { status: "forbidden"; email: string | null };

/**
 * Camada de acesso a dados: verifica sessão + presença em app_admins.
 * Memoizado por requisição com React.cache.
 */
export const checkAdmin = cache(async (): Promise<AdminCheck> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "anonymous" };

  const { data: isAdmin, error } = await supabase.rpc("is_admin");
  if (error || !isAdmin) return { status: "forbidden", email: user.email ?? null };

  return { status: "ok", session: { supabase, user: { id: user.id, email: user.email ?? null } } };
});

/** Para Server Components: redireciona se não for o administrador. */
export async function requireAdmin(): Promise<AdminSession> {
  const result = await checkAdmin();
  if (result.status === "anonymous") redirect("/login");
  if (result.status === "forbidden") redirect("/unauthorized");
  return result.session;
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Acesso não autorizado");
  }
}

/** Para Server Actions: lança erro em vez de redirecionar. */
export async function assertAdmin(): Promise<AdminSession> {
  const result = await checkAdmin();
  if (result.status !== "ok") throw new UnauthorizedError();
  return result.session;
}

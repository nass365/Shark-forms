import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { ClientKind, ClientStatus, MemberRole } from "@/types/database";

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

/* ------------------------------------------------------------ equipe (NASS OS)
 * Permissões por cliente. A regra vive no banco (my_access e RLS): aqui só
 * decidimos o que mostrar e devolvemos erros claros. */

export type Permission =
  | "leads.read" | "leads.write" | "leads.delete" | "leads.export"
  | "ads.read" | "ads.connect" | "ads.analyze" | "ads.approve" | "ads.rules"
  | "stages.manage" | "clients.manage" | "members.manage" | "audit.read";

export type ClientAccess = {
  clientId: string;
  kind: ClientKind;
  name: string;
  slug: string;
  status: ClientStatus;
  role: MemberRole;
  permissions: Permission[];
};

export type MemberSession = AdminSession & { access: ClientAccess[]; isAgency: boolean; agencyRole: "owner" | "admin" | null };

type MemberCheck = { status: "ok"; session: MemberSession } | { status: "anonymous" } | { status: "forbidden" };

export const checkMember = cache(async (): Promise<MemberCheck> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "anonymous" };

  const { data, error } = await supabase.rpc("my_access");
  if (error) throw error;
  if (data.length === 0) return { status: "forbidden" };

  const access = data.map((r) => ({
    clientId: r.client_id,
    kind: r.kind,
    name: r.name,
    slug: r.slug,
    status: r.status,
    role: r.role,
    permissions: r.permissions as Permission[],
  }));
  const role = access[0].role;
  const agencyRole = role === "owner" || role === "admin" ? role : null;
  return {
    status: "ok",
    session: { supabase, user: { id: user.id, email: user.email ?? null }, access, isAgency: agencyRole !== null, agencyRole },
  };
});

/** Para Server Components: qualquer pessoa da equipe. */
export async function requireMember(): Promise<MemberSession> {
  const result = await checkMember();
  if (result.status === "anonymous") redirect("/login");
  if (result.status === "forbidden") redirect("/unauthorized");
  return result.session;
}

/** Para Server Components: só a agência (dono ou administrador). */
export async function requireAgency(): Promise<MemberSession> {
  const session = await requireMember();
  if (!session.isAgency) redirect("/clients");
  return session;
}

export type ClientSession = MemberSession & { client: ClientAccess; can: (permission: Permission) => boolean };

/** Cliente da URL. Sem acesso responde 404: não revela que o cliente existe. */
export async function requireClient(slug: string): Promise<ClientSession> {
  const session = await requireMember();
  const client = session.access.find((c) => c.slug === slug);
  if (!client) notFound();
  return { ...session, client, can: (p) => client.permissions.includes(p) };
}

/** Para Server Actions e rotas: exige a permissão naquele cliente. */
export async function assertPermission(clientId: string, permission: Permission): Promise<ClientSession> {
  const result = await checkMember();
  const client = result.status === "ok" ? result.session.access.find((c) => c.clientId === clientId) : undefined;
  if (result.status !== "ok" || !client?.permissions.includes(permission)) throw new UnauthorizedError();
  return { ...result.session, client, can: (p) => client.permissions.includes(p) };
}

export async function assertMember(): Promise<MemberSession> {
  const result = await checkMember();
  if (result.status !== "ok") throw new UnauthorizedError();
  return result.session;
}

export async function assertAgency(): Promise<MemberSession> {
  const session = await assertMember();
  if (!session.isAgency) throw new UnauthorizedError();
  return session;
}

/** Para Server Components: redireciona se não for o administrador. */
export async function requireAdmin(): Promise<AdminSession> {
  const result = await checkAdmin();
  if (result.status === "anonymous") redirect("/login");
  // Pessoas de um cliente entram no CRM delas, não nos formulários.
  if (result.status === "forbidden") redirect((await checkMember()).status === "ok" ? "/clients" : "/unauthorized");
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

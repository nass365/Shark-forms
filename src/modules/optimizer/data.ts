import "server-only";
import type { ClientSession } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { writesEnabled } from "@/modules/ads/config";
import { listClientAdAccounts } from "@/modules/ads/data";
import type { Database } from "@/types/database";
import { DEFAULT_SETTINGS, KIND_LABELS, type Change, type Details } from "./model";

type Row = Database["public"]["Tables"]["optimizer_actions"]["Row"];
export type ActionView = Omit<Row, "before" | "after" | "observed" | "result" | "details"> & {
  before: Change | null; after: Change | null; observed: Change | null; result: Change | null; details: Details; decidedBy: string | null;
};
export const HISTORY_SIZE = 50;
/** A redução vem antes do aumento que depende dela. */
const ORDER = Object.keys(KIND_LABELS);

/** A permissão ads.analyze já precisa ter sido conferida; a RLS confere de novo. */
export async function getOptimizer(session: Pick<ClientSession, "supabase" | "client" | "can" | "isAgency">, accountId?: string) {
  const { supabase, client } = session;
  const accounts = await listClientAdAccounts(session as ClientSession);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;
  const now = new Date().toISOString();
  const own = () => supabase.from("optimizer_actions").select("*").eq("client_id", client.clientId);
  const [settings, global, open, history, runs, connection] = await Promise.all([
    supabase.from("optimizer_settings").select("*").eq("client_id", client.clientId).maybeSingle(),
    supabase.from("optimizer_global").select("*").maybeSingle(),
    own().eq("status", "proposed").gt("expires_at", now).order("created_at").limit(200),
    own().neq("status", "proposed").order("created_at", { ascending: false }).limit(HISTORY_SIZE),
    supabase.from("optimizer_runs").select("*").eq("client_id", client.clientId).order("created_at", { ascending: false }).limit(20),
    // Quem não é da agência não lê a conexão; aqui só sai um sim ou não.
    account ? createAdminClient().from("meta_connections").select("can_write, status, expires_at").eq("id", account.connection_id).maybeSingle() : null,
  ]);
  for (const r of [settings, global, open, history, runs, connection]) if (r?.error) throw r.error;

  const rows = [...open.data!, ...history.data!];
  const ids = [...new Set([...rows.map((r) => r.decided_by), settings.data?.stopped_by, global.data?.stopped_by].filter((id): id is string => !!id))];
  const people = ids.length ? await supabase.from("profiles").select("user_id, full_name").in("user_id", ids) : { data: [], error: null };
  if (people.error) throw people.error;
  const names = new Map(people.data.map((p) => [p.user_id, p.full_name]));
  const view = (r: Row): ActionView => ({
    ...r, before: r.before as Change | null, after: r.after as Change | null, observed: r.observed as Change | null, result: r.result as Change | null,
    details: r.details as unknown as Details, decidedBy: r.decided_by ? (names.get(r.decided_by) ?? "Equipe") : null,
  });
  const c = connection?.data;
  const stop = global.data?.stopped_at ? { scope: "global" as const, at: global.data.stopped_at, by: global.data.stopped_by } : settings.data?.stopped_at ? { scope: "client" as const, at: settings.data.stopped_at, by: settings.data.stopped_by } : null;
  return {
    accounts, account,
    saved: settings.data !== null, settings: settings.data ?? DEFAULT_SETTINGS,
    stop: stop && { ...stop, by: (stop.by && names.get(stop.by)) || "Equipe" },
    canWrite: !!c && c.can_write && c.status === "active" && (!c.expires_at || c.expires_at > now), writesEnabled: writesEnabled(),
    open: open.data!.map(view).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)), history: history.data!.map(view),
    lastRun: account ? (runs.data!.find((r) => r.ad_account_id === account.id) ?? null) : null,
  };
}

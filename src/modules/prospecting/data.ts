import "server-only";
import type { MemberSession } from "@/lib/auth";
import type { ProspectStatus } from "@/types/database";
import { emailConfig, placesConfig, whatsappConfig } from "./config";

export const VIEWS = {
  contato: { label: "Primeiro contato", statuses: ["qualified"] }, equipe: { label: "Com a equipe", statuses: ["human"] }, conversa: { label: "Em conversa", statuses: ["talking"] },
  reuniao: { label: "Reuniões", statuses: ["meeting"] }, "sem-site": { label: "Sem site", statuses: ["no_site"] }, encerradas: { label: "Encerradas", statuses: ["lost", "opted_out"] },
} as const satisfies Record<string, { label: string; statuses: ProspectStatus[] }>;
export type View = keyof typeof VIEWS;
export type Summary = { qualified_today: number; searches_today: number; searches_month: number; by_status: Partial<Record<ProspectStatus, number>> };
const PAGE = 50;

export const channels = () => ({ google: placesConfig() !== null, whatsapp: whatsappConfig() !== null, template: Boolean(whatsappConfig()?.template), email: emailConfig() !== null });

export async function getProspecting({ supabase }: MemberSession, view: View) {
  const [settings, summary, list] = await Promise.all([
    supabase.from("prospecting_settings").select("*").single(),
    supabase.rpc("prospecting_summary"),
    supabase.from("prospects").select("id, place_id, name, city, uf, phone, score, tier, status, human_reason, retry_at, updated_at, strategy, created_at").in("status", [...VIEWS[view].statuses]).order("score", { ascending: false }).order("created_at", { ascending: false }).limit(200),
  ]);
  for (const r of [settings, summary, list]) if (r.error) throw r.error;
  const now = new Date().toISOString();
  // Quem pediu para falar depois só volta à fila na data.
  const rows = list.data!.filter((p) => view !== "contato" || !p.retry_at || p.retry_at <= now);
  return { settings: settings.data!, summary: summary.data as Summary, rows: rows.slice(0, PAGE), total: rows.length };
}

export async function getProspect({ supabase }: MemberSession, id: string) {
  const { data: prospect, error } = await supabase.from("prospects").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!prospect) return null;
  const [permissions, messages, events, team] = await Promise.all([
    supabase.from("contact_permissions").select("*").eq("prospect_id", id).order("created_at"),
    supabase.from("prospect_messages").select("*").eq("prospect_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.from("prospect_events").select("*").eq("prospect_id", id).order("id", { ascending: false }).limit(50),
    supabase.from("profiles").select("user_id, full_name"),
  ]);
  for (const r of [permissions, messages, events, team]) if (r.error) throw r.error;
  return { prospect, permissions: permissions.data!, messages: messages.data!.reverse(), events: events.data!, names: new Map(team.data!.map((p) => [p.user_id, p.full_name])) };
}

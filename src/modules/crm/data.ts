import "server-only";
import type { ClientSession } from "@/lib/auth";
import { dateBounds } from "@/lib/responses/filters";
import type { Database } from "@/types/database";
import type { LeadFilters } from "./filters";
import { searchTerm } from "./model";

/**
 * Consultas do CRM. Recebem a sessão já presa a um cliente e filtram por
 * client_id; o RLS repete a regra no banco.
 */
type Tables = Database["public"]["Tables"];
export type Stage = Pick<Tables["crm_stages"]["Row"], "id" | "name" | "kind" | "position" | "is_qualified">;
export type Person = { user_id: string; full_name: string };
const LEAD_COLUMNS =
  "id, stage_id, name, company, phone, email, city, value_cents, owner_id, source, form_title, campaign, created_at, stage_changed_at" as const;
export type LeadItem = Pick<
  Tables["crm_leads"]["Row"],
  | "id" | "stage_id" | "name" | "company" | "phone" | "email" | "city" | "value_cents" | "owner_id" | "source" | "form_title" | "campaign"
  | "created_at" | "stage_changed_at"
>;
export type FilterOptions = { campaigns: string[]; forms: { id: string; title: string }[] };

export const LEADS_PAGE_SIZE = 25;
export const BOARD_MAX = 500;
const EXPORT_BATCH = 1000;
const EXPORT_MAX = 20_000;

type Session = Pick<ClientSession, "supabase" | "client">;

export async function listStages({ supabase, client }: Session): Promise<Stage[]> {
  const { data, error } = await supabase.from("crm_stages").select("id, name, kind, position, is_qualified").eq("client_id", client.clientId).order("position");
  if (error) throw error;
  return data;
}

export async function listPeople({ supabase, client }: Session): Promise<Person[]> {
  const { data, error } = await supabase.rpc("assignable_people", { p_client: client.clientId });
  if (error) throw error;
  return data;
}

export async function getFilterOptions({ supabase, client }: Session): Promise<FilterOptions> {
  const { data, error } = await supabase.rpc("crm_filter_options", { p_client: client.clientId });
  if (error) throw error;
  return data as unknown as FilterOptions;
}

function leadsQuery({ supabase, client }: Session, filters: LeadFilters, stages: Stage[]) {
  let query = supabase.from("crm_leads").select(LEAD_COLUMNS, { count: "exact" }).eq("client_id", client.clientId);
  if (filters.q) query = query.ilike("search", `%${searchTerm(filters.q)}%`);
  if (filters.stageId) query = query.eq("stage_id", filters.stageId);
  if (filters.kind) query = query.in("stage_id", stages.filter((s) => s.kind === filters.kind).map((s) => s.id));
  if (filters.ownerId === "none") query = query.is("owner_id", null);
  else if (filters.ownerId) query = query.eq("owner_id", filters.ownerId);
  if (filters.source) query = query.eq("source", filters.source);
  if (filters.campaign) query = query.eq("campaign", filters.campaign);
  if (filters.formId) query = query.eq("form_id", filters.formId);
  const { gte, lt } = dateBounds(filters);
  if (gte) query = query.gte("created_at", gte);
  if (lt) query = query.lt("created_at", lt);
  return query;
}

export async function getBoard(session: Session, filters: LeadFilters, stages: Stage[]) {
  const { data, error, count } = await leadsQuery(session, filters, stages).order("stage_changed_at", { ascending: false }).limit(BOARD_MAX);
  if (error) throw error;
  return { leads: data as LeadItem[], total: count ?? 0 };
}

export async function listLeads(session: Session, filters: LeadFilters, stages: Stage[], page: number) {
  const start = (page - 1) * LEADS_PAGE_SIZE;
  const { data, error, count } = await leadsQuery(session, filters, stages)
    .order("created_at", { ascending: false })
    .order("id")
    .range(start, start + LEADS_PAGE_SIZE - 1);
  // Página além do fim: lista vazia em vez de erro.
  if (error && error.code !== "PGRST103") throw error;
  return { leads: (data ?? []) as LeadItem[], total: count ?? 0 };
}

export async function listLeadsForExport(session: Session, filters: LeadFilters, stages: Stage[]): Promise<LeadItem[]> {
  const all: LeadItem[] = [];
  while (all.length < EXPORT_MAX) {
    const { data, error } = await leadsQuery(session, filters, stages)
      .order("created_at", { ascending: false })
      .order("id")
      .range(all.length, all.length + EXPORT_BATCH - 1);
    if (error && error.code !== "PGRST103") throw error;
    all.push(...((data ?? []) as LeadItem[]));
    if (!data || data.length < EXPORT_BATCH) break;
  }
  return all;
}

export async function getLead({ supabase, client }: Session, leadId: string) {
  const byLead = { client_id: client.clientId, lead_id: leadId };
  const [lead, sources, activities, appointments, proposals] = await Promise.all([
    supabase.from("crm_leads").select("*").eq("client_id", client.clientId).eq("id", leadId).maybeSingle(),
    supabase.from("crm_lead_sources").select("*").match(byLead).order("created_at", { ascending: false }).limit(50),
    supabase.from("crm_activities").select("*").match(byLead).order("created_at", { ascending: false }).limit(200),
    supabase.from("crm_appointments").select("*").match(byLead).order("starts_at", { ascending: false }).limit(50),
    supabase.from("crm_proposals").select("*").match(byLead).order("created_at", { ascending: false }).limit(50),
  ]);
  for (const r of [lead, sources, activities, appointments, proposals]) if (r.error) throw r.error;
  if (!lead.data) return null;

  const authorIds = [...new Set((activities.data ?? []).map((a) => a.author_id).filter((v): v is string => v !== null))];
  const { data: authors, error } = authorIds.length
    ? await supabase.from("profiles").select("user_id, full_name").in("user_id", authorIds)
    : { data: [], error: null };
  if (error) throw error;
  const names = new Map(authors.map((a) => [a.user_id, a.full_name]));

  return {
    lead: lead.data,
    sources: sources.data ?? [],
    activities: (activities.data ?? []).map((a) => ({ ...a, author: a.author_id ? (names.get(a.author_id) ?? "Equipe") : "Sistema" })),
    appointments: appointments.data ?? [],
    proposals: proposals.data ?? [],
  };
}
export type LeadDetail = NonNullable<Awaited<ReturnType<typeof getLead>>>;

export async function listAppointments({ supabase, client }: Session, view: "next" | "past") {
  const now = new Date();
  // "Próximos" inclui o dia de hoje inteiro, para marcar presença depois do horário.
  const cutoff = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();
  const base = supabase.from("crm_appointments").select("*").eq("client_id", client.clientId);
  const { data, error } = await (view === "next"
    ? base.gte("starts_at", cutoff).order("starts_at").limit(200)
    : base.lt("starts_at", cutoff).order("starts_at", { ascending: false }).limit(200));
  if (error) throw error;
  const leadIds = [...new Set(data.map((a) => a.lead_id))];
  const { data: leads, error: leadsError } = leadIds.length
    ? await supabase.from("crm_leads").select("id, name, phone").eq("client_id", client.clientId).in("id", leadIds)
    : { data: [], error: null };
  if (leadsError) throw leadsError;
  const byId = new Map(leads.map((l) => [l.id, l]));
  return data.map((a) => ({ ...a, lead: byId.get(a.lead_id) ?? null }));
}
export type AppointmentItem = Awaited<ReturnType<typeof listAppointments>>[number];

export type ReportGroup = { label: string; total: number; won: number; won_value: number };
export type Report = {
  total: number; open: number; won: number; lost: number; open_value: number; won_value: number;
  stages: { label: string; kind: "open" | "won" | "lost"; total: number }[];
  groups: Partial<Record<"source" | "campaign" | "form" | "owner" | "lost_reason", ReportGroup[]>>;
  appointments: { total: number; done: number; no_show: number };
};

export async function getReport({ supabase, client }: Session, filters: Pick<LeadFilters, "from" | "to">): Promise<Report> {
  const { gte, lt } = dateBounds(filters);
  const { data, error } = await supabase.rpc("crm_report", { p_client: client.clientId, ...(gte ? { p_from: gte } : {}), ...(lt ? { p_to: lt } : {}) });
  if (error) throw error;
  return data as unknown as Report;
}

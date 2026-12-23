import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalDb } from "../../scripts/local-supabase/db.mjs";
import { LOCAL_PASSWORD, seed, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import type { ClientSession } from "@/lib/auth";
import { getBoard, getFilterOptions, getLead, getReport, listAppointments, listLeads, listLeadsForExport, listPeople, listStages } from "@/modules/crm/data";
import { parseLeadFilters } from "@/modules/crm/filters";
import type { Database } from "@/types/database";

/** As consultas das telas, pelo cliente do Supabase, contra o Postgres com RLS. */
let server: Server;
let url: string;
let ids: Awaited<ReturnType<typeof seed>>;

async function login(user: { email: string }) {
  const supabase = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.auth.signInWithPassword({ email: user.email, password: LOCAL_PASSWORD });
  if (error) throw error;
  return supabase;
}
const sessionOf = (supabase: Awaited<ReturnType<typeof login>>, clientId: string) => ({ supabase, client: { clientId } }) as unknown as ClientSession;
const names = (list: { name: string }[]) => list.map((l) => l.name).sort();

beforeAll(async () => {
  const db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  server = createSupabaseServer(db, { passwords });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe("consultas do CRM", () => {
  it("filtra, pesquisa e pagina os leads", async () => {
    const s = sessionOf(await login(USERS.owner), ids.sorriso);
    const stages = await listStages(s);
    const find = async (params: Record<string, string>) => names((await listLeads(s, parseLeadFilters(params), stages, 1)).leads);

    expect(await find({})).toEqual(["Ana Souza", "João Pereira", "Márcia Lima", "Rui Alves"]);
    expect(await find({ q: "joao" })).toEqual(["João Pereira"]);
    expect(await find({ q: "MÁRCIA" })).toEqual(["Márcia Lima"]);
    expect(await find({ q: "(11) 95555-0013" })).toEqual(["Ana Souza"]);
    expect(await find({ q: "%" })).toEqual([]);
    expect(await find({ source: "form" })).toEqual(["Ana Souza", "Rui Alves"]);
    expect(await find({ campaign: "implante-dez" })).toEqual(["Ana Souza", "João Pereira", "Rui Alves"]);
    expect(await find({ form: ids.form })).toEqual(["Ana Souza", "Rui Alves"]);
    expect(await find({ owner: "none" })).toHaveLength(4);
    expect(await find({ kind: "won" })).toEqual([]);
    expect(await find({ stage: stages[0].id })).toHaveLength(4);
    expect(await find({ period: "custom", from: "2020-01-01", to: "2020-01-02" })).toEqual([]);

    const beyond = await listLeads(s, parseLeadFilters({}), stages, 9);
    expect(beyond.leads).toEqual([]);
    expect((await getBoard(s, parseLeadFilters({}), stages)).total).toBe(4);
    expect(await listLeadsForExport(s, parseLeadFilters({}), stages)).toHaveLength(4);
    expect(await getFilterOptions(s)).toEqual({ campaigns: ["clareamento", "implante-dez"], forms: [{ id: ids.form, title: "Avaliação gratuita" }] });
    expect((await listPeople(s)).map((p) => p.full_name)).toContain(USERS.sdr.name);
  });

  it("monta a ficha, a agenda e o relatório", async () => {
    const supabase = await login(USERS.sdr);
    const s = sessionOf(supabase, ids.sorriso);
    const stages = await listStages(s);
    const lead = (await listLeads(s, parseLeadFilters({ q: "ana souza" }), stages, 1)).leads[0];
    const starts_at = new Date(Date.now() + 86_400_000).toISOString();
    const appointment = await supabase.from("crm_appointments").insert({ client_id: ids.sorriso, lead_id: lead.id, title: "Avaliação", starts_at });
    expect(appointment.error).toBeNull();
    const won = stages.find((x) => x.kind === "won")!;
    const moved = await supabase.from("crm_leads").update({ stage_id: won.id }, { count: "exact" }).eq("client_id", ids.sorriso).eq("id", lead.id);
    expect(moved).toMatchObject({ error: null, count: 1 });

    const detail = await getLead(s, lead.id);
    expect(detail?.sources[0].utm_campaign).toBe("implante-dez");
    expect(detail?.activities.map((a) => a.type)).toEqual(expect.arrayContaining(["form_response", "appointment", "stage_change"]));
    expect(detail?.activities.find((a) => a.type === "stage_change")?.author).toBe(USERS.sdr.name);
    expect((await listAppointments(s, "next")).map((a) => a.lead?.name)).toEqual(["Ana Souza"]);
    expect(await getReport(s, {})).toMatchObject({ total: 4, won: 1, open: 3, appointments: { total: 1 } });
  });

  it("quem é de um cliente não lê nem altera outro, mesmo chamando a API direto", async () => {
    const supabase = await login(USERS.sdr);
    const other = sessionOf(supabase, ids.vida);
    expect(await listStages(other)).toEqual([]);
    expect((await listLeads(other, parseLeadFilters({}), [], 1)).total).toBe(0);
    expect(await getReport(other, {})).toMatchObject({ total: 0, open_value: 0, stages: [], groups: {} });
    const { data } = await supabase.from("crm_leads").select("name");
    expect(names(data!)).not.toContain("Segredo da Vida");
    const stolen = await supabase.from("crm_leads").insert({ client_id: ids.vida, name: "Invasor" });
    expect(stolen.error?.code).toBeTruthy();
    expect((await supabase.from("forms").select("id")).data).toEqual([]);
    expect((await supabase.from("audit_log").select("id")).data).toEqual([]);

    const anonymous = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false } });
    for (const table of ["forms", "clients", "crm_leads"] as const) {
      expect((await anonymous.from(table).select("id")).error?.code).toBe("42501");
    }

    const viewer = await login(USERS.viewer);
    const edit = await viewer.from("crm_leads").update({ name: "Alterado" }, { count: "exact" }).eq("client_id", ids.sorriso);
    expect(edit.count).toBe(0);
  });
});

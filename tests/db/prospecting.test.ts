import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalDb } from "../../scripts/local-supabase/db.mjs";
import { createProspectingServer, demoPlaces, demoSites, LOCAL_PROSPECTING, signEmail, signWhatsapp, whatsappPayload } from "../../scripts/local-supabase/prospecting.mjs";
import { LOCAL_PASSWORD, seed, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import type { Database, Json, ProspectMessageRow, ProspectRow } from "@/types/database";

const background: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (fn: () => Promise<unknown>) => void background.push(fn()) }));
import { GET as cron } from "@/app/api/cron/orchestrator/route";
import { POST as emailHook } from "@/app/api/webhooks/email/route";
import { GET as whatsappCheck, POST as whatsappHook } from "@/app/api/webhooks/whatsapp/route";
import { runOrchestrator } from "@/modules/orchestrator/run";
import { research, sendFirst } from "@/modules/prospecting/run";
import { isBusinessDay } from "@/modules/prospecting/schedule";
import { sendMessage } from "@/modules/prospecting/send";

/** Google, sites, WhatsApp e e-mail simulados. Nada sai deste computador. */
let db: PGlite;
let agency: string;
let url: string;
const sim = createProspectingServer();
const servers: Server[] = [];
const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
async function login(email: string) {
  const supabase = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.auth.signInWithPassword({ email, password: LOCAL_PASSWORD });
  if (error) throw error;
  return supabase;
}
let owner: Awaited<ReturnType<typeof login>>;
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const bella = async () => (await q<ProspectRow>("select * from prospects where domain = 'bellapele.com.br'"))[0];
const messages = (where = "true") => q<ProspectMessageRow>(`select * from prospect_messages where ${where} order by created_at`);
const stage = async (lead: string) => (await q<{ name: string; lost_reason: string | null }>("select s.name, l.lost_reason from crm_leads l join crm_stages s on s.id = l.stage_id where l.id = $1", [lead]))[0];
const settle = async () => { while (background.length) await background.shift(); };
let n = 0;
const receive = async (text: string, extra: { from?: string; id?: string; type?: string } = {}) => {
  const { body, headers } = whatsappPayload({ from: extra.from ?? "5511981111001", text, id: extra.id ?? `in-${++n}`, type: extra.type });
  const response = await whatsappHook(new Request("http://localhost/api/webhooks/whatsapp", { method: "POST", body, headers }));
  await settle();
  return response.status;
};
const call = (id: string, outcome: string, extra: Record<string, string> = {}) => owner.rpc("prospect_record_call", { p_id: id, p_outcome: outcome, ...extra });
const settings = (extra: Record<string, unknown> = {}) => owner.rpc("save_prospecting_settings", { p: { enabled: true, privacy_email: "privacidade@nass.test", ...extra } as Json });
/** Autorizada por telefone, com o WhatsApp do site. */
async function authorized() {
  await research();
  const p = await bella();
  expect((await call(p.id, "whatsapp", { p_who: "Ana, gerente", p_phone: "(11) 98111-1001" })).error).toBeNull();
  return p.id;
}
/** Conversa já em andamento: a clínica respondeu. */
async function talking() {
  const id = await authorized();
  await receive("Tenho interesse");
  return id;
}

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  await seed(db, passwords);
  agency = (await q<{ id: string }>("select id from clients where kind = 'agency'"))[0].id;
  url = await listen(createSupabaseServer(db, { passwords }));
  for (const [k, v] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable, SUPABASE_SECRET_KEY: LOCAL_KEYS.secret, NEXT_PUBLIC_SITE_URL: "http://localhost:3100", CRON_SECRET: "segredo-de-teste-123", PROSPECTING_LOCAL_SIMULATOR_URL: await listen(sim.server), ...LOCAL_PROSPECTING })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  owner = await login(USERS.owner.email);
}, 60_000);
beforeEach(async () => {
  await db.exec("delete from crm_leads where source in ('prospecting', 'whatsapp'); delete from prospects; delete from contact_suppressions; delete from prospecting_searches; update prospecting_settings set search_cursor = 0, stopped_at = null");
  Object.assign(sim.state, { places: demoPlaces().filter((p) => p.id !== "place-filial"), sites: demoSites(), searches: [], visits: [], sent: [], sendMode: "ok" });
  expect((await settings({ searches_per_day: 1, contacts_per_day: 30, daily_target: 30, min_score: 50 })).error).toBeNull();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("pesquisa", () => {
  it("qualifica pelo site, registra no CRM e explica o resto", async () => {
    expect(await research()).toMatchObject({ searches: 1, found: 8, qualified: 2 });
    const all = await q<ProspectRow>("select * from prospects");
    const by = Object.fromEntries(all.map((p) => [p.place_id, p.status]));
    expect(by).toMatchObject({ "place-bella": "qualified", "place-derma": "qualified", "place-corpo": "rejected", "place-curso": "rejected", "place-semcontato": "rejected", "place-fechado": "unreachable", "place-insta": "no_site", "place-semsite": "no_site" });
    const derma = all.find((p) => p.place_id === "place-derma")!;
    expect(await stage(derma.lead_id!)).toMatchObject({ name: "Prospecção" });
    expect(await q("select channel, basis from contact_permissions where prospect_id = $1", [derma.id])).toEqual([{ channel: "phone", basis: "legitimate_interest" }]);
    expect(sim.state.sent).toEqual([]);
  });
  it("mesma clínica em dois sites, ou duas unidades com o mesmo site: só uma fica", async () => {
    const all = demoPlaces();
    sim.state.places = [...all.filter((p) => ["place-bella", "place-filial"].includes(p.id as string)), { ...all[0], id: "place-bella-2" }];
    expect((await research()).qualified).toBe(1);
    expect((await q<{ status: string }>("select status from prospects order by status")).map((p) => p.status)).toEqual(["qualified", "rejected", "rejected"]);
  });
  it("não guarda conteúdo do Google nem contato de clínica descartada", async () => {
    await research();
    expect(sim.state.searches[0].mask).toBe("places.id,places.websiteUri,places.businessStatus,nextPageToken");
    expect(JSON.stringify([await q("select * from prospects"), await q("select * from prospecting_searches"), await q("select * from prospect_events")])).not.toContain("NOME DO GOOGLE");
    expect(await q("select 1 from prospects where status not in ('qualified') and (name is not null or phone is not null or email is not null or site_url is not null)")).toEqual([]);
  });
  it("robots.txt bloqueado: a página não é aberta; o robô se identifica", async () => {
    await research();
    expect(sim.state.visits.filter((v) => v.host === "fechado.com.br").map((v) => v.path)).toEqual(["/robots.txt"]);
    expect(sim.state.visits.every((v) => v.agent?.includes("ClinicProspector"))).toBe(true);
  });
  it("não repete clínica, e para nos limites do dia, do mês e da meta", async () => {
    await research();
    expect((await research()).searches).toBe(0);
    await settings({ searches_per_day: 3 });
    expect(await research()).toMatchObject({ searches: 2, found: 0 });
    await db.exec("delete from prospecting_searches; insert into prospecting_searches (term, city, uf, created_at) select 'x', 'y', 'SP', now() - interval '2 days' from generate_series(1, 900)");
    expect((await research()).searches).toBe(0);
    await db.exec("delete from prospecting_searches");
    await settings({ daily_target: 2 });
    expect((await research()).searches).toBe(0);
  });
  it("desligada ou parada, nem consulta o Google", async () => {
    await settings({ enabled: false });
    expect((await research()).searches).toBe(0);
    await settings();
    await owner.rpc("prospecting_set_stopped", { p_stopped: true });
    expect((await research()).searches).toBe(0);
    expect(sim.state.searches).toEqual([]);
  });
  it("redirecionamento para endereço interno ou rede social não é seguido", async () => {
    sim.state.sites = { "a.com.br": { "/": { redirect: "http://169.254.169.254/latest" } }, "b.com.br": { "/": { redirect: "https://www.instagram.com/b" } } } as never;
    sim.state.places = [{ id: "a", websiteUri: "https://a.com.br/" }, { id: "b", websiteUri: "https://b.com.br/" }, { id: "c", websiteUri: "http://127.0.0.1/" }, { id: "d", websiteUri: "http://localhost:5432/" }] as never;
    await research();
    expect(sim.state.visits.map((v) => v.host)).not.toContain("169.254.169.254");
    expect(await q("select place_id, status from prospects where status = 'qualified'")).toEqual([]);
  });
});

describe("contato", () => {
  it("sem autorização nada sai, por canal nenhum", async () => {
    await research();
    const p = await bella();
    expect(await sendFirst(p.id, "whatsapp")).toMatchObject({ status: "refused", error: "Falta autorização registrada para este canal" });
    expect(await sendFirst(p.id, "email")).toMatchObject({ status: "refused" });
    expect(await sendMessage(p, "whatsapp", "human", "oi", { author: USERS.owner.id })).toMatchObject({ status: "refused" });
    await runOrchestrator();
    expect(sim.state.sent).toEqual([]);
  });
  it("autorização exige quem autorizou e vale só para aquele canal", async () => {
    await research();
    const p = await bella();
    expect((await call(p.id, "whatsapp")).error?.message).toBe("Informe quem autorizou");
    await call(p.id, "whatsapp", { p_who: "Ana", p_phone: "11 98111-1001" });
    expect(await q("select channel, basis, evidence, recorded_by from contact_permissions where basis = 'consent'")).toEqual([{ channel: "whatsapp", basis: "consent", evidence: "Autorizou contato por WhatsApp por telefone. Quem autorizou: Ana", recorded_by: USERS.owner.id }]);
    expect(await sendFirst(p.id, "email")).toMatchObject({ status: "refused", error: "Falta autorização registrada para este canal" });
    expect(await stage(p.lead_id!)).toMatchObject({ name: "Contato feito" });
  });
  it("iniciativa nossa só em horário comercial, uma vez, e como modelo aprovado", async () => {
    const id = await authorized();
    const refusal = async (at: string) => (await q<{ r: string | null }>(`select private.send_refusal(p, 'whatsapp', 'first', true) r from prospects p where id = $1 and $2::text is not null`, [id, at]))[0].r;
    const open = await refusal("agora");
    const local = new Date(Date.now() - 3 * 3_600_000);
    const business = ![0, 6].includes(local.getUTCDay()) && local.getUTCHours() >= 9 && local.getUTCHours() < 18;
    expect(open).toBe(business && isBusinessDay(Math.floor(local.getTime() / 86_400_000) * 86_400_000) ? null : "Fora do horário comercial");
    if (open) return;
    expect(await sendFirst(id, "whatsapp")).toMatchObject({ status: "sent" });
    expect(sim.state.sent[0].body.type).toBe("template");
    expect(await sendFirst(id, "whatsapp")).toMatchObject({ status: "refused", error: "A primeira mensagem já foi enviada" });
  });
  it("três ligações sem resposta encerram", async () => {
    await research();
    const p = await bella();
    for (let i = 0; i < 3; i++) await call(p.id, "no_answer");
    expect((await bella()).status).toBe("lost");
    expect(await q("select 1 from crm_activities where lead_id = $1 and type = 'call'", [p.lead_id])).toHaveLength(3);
  });
});

describe("conversa", () => {
  it("do interesse à reunião, com o CRM atualizado em cada passo", async () => {
    const id = await talking();
    expect(sim.state.sent.at(-1)!.text).toContain("anúncios pagos hoje");
    await receive("não");
    await receive("Sou eu, a dona");
    expect(sim.state.sent.at(-1)!.text).toContain("1. ");
    expect(await stage((await bella()).lead_id!)).toMatchObject({ name: "Qualificada" });
    await receive("2");
    const p = await bella();
    expect(p).toMatchObject({ id, status: "meeting", answers: { ads: "não", decision: "Sou eu, a dona" } });
    const [meeting] = await q<{ starts_at: Date; status: string }>("select starts_at, status from crm_appointments where lead_id = $1", [p.lead_id]);
    expect(meeting.starts_at.getTime()).toBe((p.answers as { offered: number[] }).offered[1]);
    expect(await stage(p.lead_id!)).toMatchObject({ name: "Reunião marcada" });
    expect(sim.state.sent.at(-1)!.text).toContain("Combinado");
    expect((await messages("direction = 'in'")).every((m) => m.handled_at && m.intent)).toBe(true);
    expect((await q("select 1 from crm_activities where lead_id = $1 and type = 'whatsapp'", [p.lead_id])).length).toBeGreaterThan(6);
  });
  it("PARAR bloqueia na hora, em todos os canais e para sempre", async () => {
    const id = await talking();
    await receive("não quero mais receber mensagens");
    const p = await bella();
    expect(p.status).toBe("opted_out");
    expect(await stage(p.lead_id!)).toMatchObject({ name: "Perdido", lost_reason: "Pediu para não ser contatada" });
    expect(sim.state.sent.at(-1)!.text).toContain("não vamos mais entrar em contato");
    const count = sim.state.sent.length;
    await receive("oi");
    await receive("PARAR");
    expect(await sendMessage(p, "whatsapp", "human", "oi", { author: USERS.owner.id })).toMatchObject({ status: "refused", error: "Esta clínica pediu para não ser contatada" });
    expect((await call(id, "whatsapp", { p_who: "Ana" })).error).not.toBeNull();
    expect((await owner.rpc("prospect_assign", { p_id: id, p_human: false })).error).not.toBeNull();
    expect(sim.state.sent).toHaveLength(count);
    expect(await q("select 1 from contact_permissions where prospect_id = $1 and revoked_at is null", [id])).toEqual([]);
  });
  it("excluir apaga tudo, mas a clínica não volta em outra pesquisa", async () => {
    const id = await talking();
    const { lead_id } = await bella();
    expect((await owner.rpc("prospect_erase", { p_id: id })).error).toBeNull();
    expect(await q("select 1 from crm_leads where id = $1", [lead_id])).toEqual([]);
    expect(await messages()).toEqual([]);
    expect(JSON.stringify(await q("select * from contact_suppressions"))).not.toMatch(/bellapele|1111001/);
    // Se escrever de novo pelo número antigo (sem o nono dígito), o bloqueio continua.
    await receive("oi", { from: "551181111001" });
    const [back] = await q<ProspectRow>("select * from prospects where source = 'inbound'");
    expect(await sendMessage(back, "whatsapp", "human", "oi", { author: USERS.owner.id })).toMatchObject({ status: "refused", error: "Esta clínica pediu para não ser contatada" });
    await db.exec("delete from prospects");
    await db.exec("delete from prospecting_searches");
    await research();
    expect(await bella()).toBeUndefined();
  });
  it("assunto complexo vai para uma pessoa e o agente se cala, menos para PARAR", async () => {
    await talking();
    await receive("vou falar com meu advogado");
    expect(await bella()).toMatchObject({ status: "human", human_reason: "Assunto jurídico, reclamação ou LGPD" });
    const count = sim.state.sent.length;
    await receive("tenho interesse");
    expect(sim.state.sent).toHaveLength(count);
    await receive("parem de mandar mensagem");
    expect((await bella()).status).toBe("opted_out");
  });
  it("aviso repetido da Meta não gera segunda resposta; duas mensagens juntas, uma resposta", async () => {
    await talking();
    const count = sim.state.sent.length;
    await receive("não", { id: "rep" });
    await receive("não", { id: "rep" });
    expect(sim.state.sent).toHaveLength(count + 1);
    const { id } = await bella();
    for (const [i, text] of ["oi", "sou eu quem decide"].entries()) await q("select prospect_inbound('whatsapp', '5511981111001', $1, $2)", [`j${i}`, text]);
    const { handleProspect } = await import("@/modules/prospecting/run");
    await Promise.all([handleProspect(id), handleProspect(id)]);
    expect(sim.state.sent).toHaveLength(count + 2);
    expect((await bella()).answers).toMatchObject({ decision: "sou eu quem decide" });
  });
  it("envio sem confirmação não é repetido e chama uma pessoa", async () => {
    await talking();
    sim.state.sendMode = "lose";
    const count = sim.state.sent.length;
    await receive("não");
    expect(sim.state.sent).toHaveLength(count + 1);
    expect((await bella()).status).toBe("human");
    sim.state.sendMode = "ok";
    await runOrchestrator();
    expect(sim.state.sent).toHaveLength(count + 1);
    expect((await messages("status = 'uncertain'"))).toHaveLength(1);
  });
  it("recusa do provedor fica registrada com o motivo", async () => {
    await talking();
    sim.state.sendMode = "reject";
    await receive("não");
    expect((await messages("status = 'failed'"))[0].error).toContain("não recebe mensagens no WhatsApp");
    expect((await bella()).status).toBe("human");
  });
  it("depois de 24 horas, texto livre é recusado", async () => {
    await talking();
    await db.exec("update prospect_messages set created_at = created_at - interval '25 hours'");
    expect(await sendMessage(await bella(), "whatsapp", "human", "oi", { author: USERS.owner.id })).toMatchObject({ status: "refused", error: expect.stringContaining("24 horas") });
  });
  it("parada de emergência: registra o que chega e não envia nada, nem da equipe", async () => {
    await talking();
    await owner.rpc("prospecting_set_stopped", { p_stopped: true });
    const count = sim.state.sent.length;
    await receive("não");
    expect(await sendMessage(await bella(), "whatsapp", "human", "oi", { author: USERS.owner.id })).toMatchObject({ status: "refused", error: "A parada de emergência está ligada" });
    expect(sim.state.sent).toHaveLength(count);
    expect((await messages("direction = 'in'")).at(-1)!.body).toBe("não");
  });
  it("áudio vai para uma pessoa; número desconhecido também, sem resposta automática", async () => {
    await talking();
    await receive("", { type: "audio" });
    expect((await bella()).human_reason).toContain("áudio");
    const count = sim.state.sent.length;
    await receive("Olá, vi o anúncio", { from: "5548999990000" });
    expect(await q("select status, source from prospects where phone = '+5548999990000'")).toEqual([{ status: "human", source: "inbound" }]);
    expect(sim.state.sent).toHaveLength(count);
  });
  it("reconhece o número mesmo sem o nono dígito", async () => {
    await authorized();
    await receive("Tenho interesse", { from: "551181111001" });
    expect(await messages("direction = 'in'")).toHaveLength(1);
    expect((await q("select 1 from prospects where source = 'inbound'"))).toEqual([]);
  });
});

describe("e-mail", () => {
  const hook = async (payload: Record<string, unknown>, at?: number) => {
    const { body, headers } = signEmail(payload, at);
    const r = await emailHook(new Request("http://localhost/api/webhooks/email", { method: "POST", body, headers }));
    await settle();
    return r.status;
  };
  const reply = async (id: string, text: string, from = "Recepção <contato@bellapele.com.br>", headers = {}) => { sim.state.mails.set(id, { from, subject: "Re: Informações", text, headers }); return hook({ type: "email.received", data: { email_id: id } }); };
  async function byEmail() {
    await research();
    const p = await bella();
    expect((await call(p.id, "email", { p_who: "Ana" })).error).toBeNull();
    return p;
  }
  it("conversa, ignora resposta de férias e desconhecidos", async () => {
    await byEmail();
    await reply("m1", "Tenho interesse\n\n> responda PARAR");
    expect(sim.state.sent.at(-1)).toMatchObject({ channel: "email", body: { to: ["contato@bellapele.com.br"] } });
    expect(sim.state.sent.at(-1)!.text).toContain("responda PARAR");
    const count = sim.state.sent.length;
    await reply("m2", "Estou de férias", undefined, { "Auto-Submitted": "auto-replied" });
    await reply("m3", "Compre aqui", "x@spam.test");
    expect(sim.state.sent).toHaveLength(count);
    expect(await messages("direction = 'in'")).toHaveLength(1);
  });
  it("marcação de spam bloqueia; devolução revoga a autorização", async () => {
    const p = await byEmail();
    await reply("m1", "Tenho interesse");
    const [sent] = await messages("direction = 'out' and channel = 'email' and kind = 'reply'");
    await hook({ type: "email.bounced", data: { email_id: sent.external_id } });
    expect(await q("select 1 from contact_permissions where channel = 'email' and revoked_at is null")).toEqual([]);
    await hook({ type: "email.complained", data: { email_id: sent.external_id } });
    expect((await q<ProspectRow>("select status from prospects where id = $1", [p.id]))[0].status).toBe("opted_out");
  });
  it("assinatura errada ou velha é recusada", async () => {
    expect(await hook({ type: "email.received", data: { email_id: "x" } }, Math.floor(Date.now() / 1000) - 600)).toBe(401);
    expect((await emailHook(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(401);
  });
});

describe("agenda", () => {
  it("banco e código concordam sobre os dias úteis, de 2026 a 2036", async () => {
    const days = await q<{ d: string; ok: boolean }>("select to_char(d, 'YYYY-MM-DD') d, private.is_business_day(d::date) ok from generate_series('2026-01-01'::date, '2036-12-31', '1 day') d");
    expect(days.filter((x) => isBusinessDay(Date.parse(x.d)) !== x.ok)).toEqual([]);
    const off = new Set(days.filter((x) => !x.ok).map((x) => x.d));
    for (const d of ["2026-12-25", "2027-02-08", "2027-02-09", "2027-03-26", "2027-05-27", "2028-04-14", "2027-01-01"]) expect(off.has(d), d).toBe(true);
    for (const d of ["2026-12-24", "2027-02-10", "2027-03-25", "2027-05-28"]) expect(off.has(d), d).toBe(false);
  });
  const book = (id: string, at: string) => q("select prospect_book($1, $2)", [id, at]);
  const nextSlot = async () => { const { bookingOptions } = await import("@/modules/prospecting/run"); return (await bookingOptions((await bella()).id))!.slots; };
  it("recusa horário ocupado, fora do expediente e passado; remarcar não duplica", async () => {
    await research();
    const p = await bella();
    const slots = await nextSlot();
    const iso = (at: number) => new Date(at).toISOString();
    const [other] = await q<{ id: string }>("select id from crm_leads where client_id = $1 and id <> $2 limit 1", [agency, p.lead_id]);
    await q("insert into crm_appointments (client_id, lead_id, title, starts_at) values ($1, $2, 'x', $3)", [agency, other.id, iso(slots[3])]);
    await expect(book(p.id, iso(slots[3]))).rejects.toThrow("acabou de ser ocupado");
    await expect(book(p.id, iso(slots[4] + 60_000))).rejects.toThrow("Horário indisponível");
    await expect(book(p.id, iso(Date.now() - 3_600_000))).rejects.toThrow("Horário indisponível");
    await book(p.id, iso(slots[5]));
    await book(p.id, iso(slots[6]));
    expect(await q("select 1 from crm_appointments where lead_id = $1", [p.lead_id])).toHaveLength(1);
    await owner.rpc("prospect_opt_out", { p_id: p.id });
    await expect(book(p.id, iso(slots[7]))).rejects.toThrow("não está mais disponível");
    await q("delete from crm_appointments where lead_id = $1", [other.id]);
  });
});

describe("acesso", () => {
  const tables = ["prospecting_settings", "prospecting_searches", "prospects", "contact_permissions", "prospect_messages", "prospect_events"] as const;
  it("cliente e SDR de cliente não veem nem mudam nada", async () => {
    await talking();
    const { id } = await bella();
    for (const email of [USERS.viewer.email, USERS.sdr.email]) {
      const who = await login(email);
      for (const t of tables) expect((await who.from(t).select("*")).data ?? [], `${email} ${t}`).toEqual([]);
      expect((await who.rpc("prospecting_summary")).data).toBeNull();
      for (const r of [await who.rpc("save_prospecting_settings", { p: { enabled: true } }), await who.rpc("prospecting_set_stopped", { p_stopped: false }), await who.rpc("prospect_record_call", { p_id: id, p_outcome: "whatsapp", p_who: "eu" }), await who.rpc("prospect_erase", { p_id: id }), await who.rpc("prospect_assign", { p_id: id, p_human: true }), await who.rpc("prospect_opt_out", { p_id: id })]) expect(r.error?.code).toBe("42501");
    }
  });
  it("nem o dono fura as travas: envio e gravação direta são só do servidor", async () => {
    await research();
    const { id } = await bella();
    expect((await owner.rpc("prospect_claim_send", { p_id: id, p_channel: "whatsapp", p_kind: "reply", p_body: "x" })).error?.code).toBe("42501");
    expect((await owner.from("contact_permissions").insert({ prospect_id: id, channel: "whatsapp", basis: "consent", evidence: "inventada" })).error?.code).toBe("42501");
    expect((await owner.from("prospects").update({ status: "talking" }).eq("id", id)).error?.code).toBe("42501");
    expect((await owner.from("contact_suppressions" as never).select("*")).error?.code).toBe("42501");
  });
  it("sem e-mail de privacidade não liga", async () => {
    expect((await settings({ privacy_email: null })).error?.message).toContain("e-mail de privacidade");
  });
  it("rotina e webhooks exigem segredo", async () => {
    expect((await cron(new Request("http://localhost"))).status).toBe(404);
    expect((await cron(new Request("http://localhost", { headers: { authorization: "Bearer segredo-de-teste-123" } }))).status).toBe(200);
    expect(whatsappCheck(new Request("http://localhost/?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1")).status).toBe(404);
    expect(await whatsappCheck(new Request(`http://localhost/?hub.mode=subscribe&hub.verify_token=${LOCAL_PROSPECTING.WHATSAPP_VERIFY_TOKEN}&hub.challenge=77`)).text()).toBe("77");
    expect((await whatsappHook(new Request("http://localhost", { method: "POST", body: "{}", headers: { "x-hub-signature-256": "sha256=00" } }))).status).toBe(401);
    const other = signWhatsapp({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "999" }, messages: [{ id: "z", from: "5511900000000", type: "text", text: { body: "oi" } }] } }] }] });
    await whatsappHook(new Request("http://localhost", { method: "POST", ...other }));
    expect(await messages()).toEqual([]);
  });
});

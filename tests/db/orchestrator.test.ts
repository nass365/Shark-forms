import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalDb, runAs } from "../../scripts/local-supabase/db.mjs";
import { createMetaServer, LOCAL_META, META_ACCOUNTS } from "../../scripts/local-supabase/meta.mjs";
import { createProspectingServer, demoPlaces, demoSites, LOCAL_PROSPECTING } from "../../scripts/local-supabase/prospecting.mjs";
import { LOCAL_PASSWORD, OPTIMIZER_RESULTS, seed, seedCampaignResults, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import { getMetaConfig } from "@/modules/ads/config";
import { authorizationUrl, completeAuthorization, createState } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import { DEFAULT_SETTINGS } from "@/modules/optimizer/model";
import { answerProspects, runOrchestrator, runTask } from "@/modules/orchestrator/run";
import { research } from "@/modules/prospecting/run";
import type { AgentTaskRow, Database, Json } from "@/types/database";

/** Meta, Google e WhatsApp simulados. Nada sai deste computador. */
let db: PGlite;
let ids: Awaited<ReturnType<typeof seed>>;
let url: string;
let account: string;
const meta = createMetaServer({ demo: true, optimizer: true });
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
type Client = Awaited<ReturnType<typeof login>>;
let owner: Client;
let admin: Client;
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const tasks = (where = "true") => q<AgentTaskRow>(`select * from agent_tasks where ${where} order by created_at, kind`);
const enqueue = async (kind: string, client: string | null, subject: string, once: string | null = null) =>
  (await q<{ id: string | null }>("select agent_enqueue($1, $2, $3, 'schedule', $4) id", [kind, client, subject, once]))[0].id;
type Claimed = { id: string; token: string; kind: string; subject: string } | null;
const claim = async (id: string | null = null, seconds = 60) => (await q<{ t: Claimed }>("select agent_claim($2, $1) t", [id, seconds]))[0].t;
const finish = async (t: Claimed, ok: boolean, retry = false) => (await q<{ s: string }>("select agent_finish($1, $2, $3, 'x', '{}', 'erro', $4) s", [t!.id, t!.token, ok, retry]))[0].s;
const mode = async (agent: string, value: string, max = 100) => expect((await owner.rpc("save_agent", { p_agent: agent, p_mode: value, p_max: max })).error).toBeNull();
const permit = async (agent: string, capability: string, granted: boolean) => (await owner.rpc("set_agent_permission", { p_agent: agent, p_capability: capability, p_granted: granted })).error;
const alerts = async () => (await owner.rpc("orchestrator_alerts")).data!;
/** Clínica com autorização e uma mensagem recebida, ainda sem resposta. */
async function conversation(text: string) {
  expect((await owner.rpc("save_prospecting_settings", { p: { enabled: true, privacy_email: "privacidade@nass.test", searches_per_day: 1, contacts_per_day: 30, daily_target: 30, min_score: 50 } as Json })).error).toBeNull();
  await research();
  const [{ id }] = await q<{ id: string }>("select id from prospects where domain = 'bellapele.com.br'");
  expect((await owner.rpc("prospect_record_call", { p_id: id, p_outcome: "whatsapp", p_who: "Ana", p_phone: "11 98111-1001" })).error).toBeNull();
  await inbound(text);
  return id;
}
let n = 0;
const inbound = (text: string) => q("select prospect_inbound('whatsapp', '5511981111001', $1, $2)", [`o${++n}`, text]);
const prospect = async (id: string) => (await q<{ status: string; human_reason: string | null }>("select status, human_reason from prospects where id = $1", [id]))[0];

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  await seedCampaignResults(db, ids, OPTIMIZER_RESULTS);
  await db.query("insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000000a', 'adm@nass.test')");
  passwords.set("00000000-0000-4000-8000-00000000000a", LOCAL_PASSWORD);
  url = await listen(createSupabaseServer(db, { passwords }));
  for (const [k, v] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable, SUPABASE_SECRET_KEY: LOCAL_KEYS.secret, NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
    META_APP_ID: LOCAL_META.appId, META_APP_SECRET: LOCAL_META.appSecret, META_TOKEN_ENCRYPTION_KEY: LOCAL_META.tokenKey, META_LOCAL_SIMULATOR_URL: await listen(meta.server), META_WRITE_ENABLED: "true",
    PROSPECTING_LOCAL_SIMULATOR_URL: await listen(sim.server), ...LOCAL_PROSPECTING,
  })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  owner = await login(USERS.owner.email);
  expect((await owner.rpc("add_member", { p_email: "adm@nass.test", p_full_name: "Adm", p_role: "admin" })).error).toBeNull();
  admin = await login("adm@nass.test");
  Object.assign(meta.state, { permissions: ["ads_read", "ads_management"] });
  const config = getMetaConfig(process.env, "http://localhost:3100")!;
  const page = await (await fetch(authorizationUrl(config, createState(USERS.owner.id, true).state))).text();
  const auth = await completeAuthorization(config, new URL(/href="([^"]+)">Continuar/.exec(page)![1].replaceAll("&amp;", "&")).searchParams.get("code")!, true);
  expect((await owner.rpc("save_meta_connection", { p_meta_user_id: auth.metaUserId, p_name: auth.name, p_expires_at: auth.expiresAt, p_ciphertext: sealToken(auth.token, config.tokenKey, auth.metaUserId), p_accounts: auth.accounts as unknown as Json, p_can_write: true })).error).toBeNull();
  await owner.from("ad_accounts").update({ client_id: ids.sorriso }).eq("meta_account_id", META_ACCOUNTS.sorriso);
  account = (await q<{ id: string }>("select id from ad_accounts where client_id = $1", [ids.sorriso]))[0].id;
}, 60_000);

beforeEach(async () => {
  await db.exec(`delete from agent_tasks; delete from agent_client_rules; delete from orchestrator_reports; update orchestrator_settings set stopped_at = null, last_run_at = null; update agent_permissions set granted = true;
    update agents set mode = 'auto', off_reason = null, enabled_at = now(), max_tasks_per_day = case when essential then null else 100 end;
    delete from optimizer_actions; delete from optimizer_runs; delete from optimizer_settings; delete from optimizer_campaign_rules; update optimizer_global set stopped_at = null; delete from campaign_analyses; delete from meta_cache;
    delete from crm_leads where source in ('prospecting', 'whatsapp'); delete from prospects; delete from contact_suppressions; delete from prospecting_searches; update prospecting_settings set enabled = false, search_cursor = 0, stopped_at = null; update meta_connections set status = 'active'`);
  Object.assign(meta.state, { failWith: null, loseReply: null, onWrite: null, requests: [] });
  Object.assign(sim.state, { places: demoPlaces().filter((p) => p.id !== "place-filial"), sites: demoSites(), searches: [], visits: [], sent: [], sendMode: "ok" });
  expect((await owner.rpc("save_optimizer_settings", { p_client: ids.sorriso, p: { ...DEFAULT_SETTINGS } as Json })).error).toBeNull();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("distribuição", () => {
  it("coordena formulários, campanhas e relatório, uma vez cada", async () => {
    const { tasks: ran } = await runOrchestrator();
    expect(ran.every((t) => t.status === "done")).toBe(true);
    expect(ran.map((t) => t.kind)).toEqual(expect.arrayContaining(["optimizer.evaluate", "analyst.analyze", "supervisor.report"]));
    expect(await q("select origin from campaign_analyses")).toEqual([{ origin: "agent" }]);
    expect(await q("select origin from optimizer_runs")).toEqual([{ origin: "scheduled" }]);
    expect(await q("select id from orchestrator_reports")).toHaveLength(1);
    // Propõe, mas não altera nada na Meta.
    expect(meta.state.requests.filter((r) => r.method === "POST")).toEqual([]);
    expect((await runOrchestrator()).tasks).toEqual([]);
  });
  it("resposta de formulário parada na fila vira lead pela central", async () => {
    await q("insert into responses (form_id, answers, status, completed_at) values ($1, '{}', 'completed', now())", [ids.form]);
    await runOrchestrator();
    expect(await tasks("kind = 'intake.process'")).toMatchObject([{ status: "done", result: { processed: 1 } }]);
  });
  it("a mesma tarefa não abre duas vezes, e aviso durante a execução faz repetir", async () => {
    const id = await enqueue("sdr.reply", null, "a");
    expect(await enqueue("sdr.reply", null, "a")).toBeNull();
    const t = await claim();
    expect(t!.id).toBe(id);
    expect(await claim()).toBeNull();
    expect(await enqueue("sdr.reply", null, "a")).toBeNull();
    expect(await finish(t, true)).toBe("queued");
    expect(await finish(await claim(), true)).toBe("done");
    await enqueue("analyst.analyze", ids.sorriso, account, "k");
    await finish(await claim(), true);
    expect(await enqueue("analyst.analyze", ids.sorriso, account, "k")).toBeNull();
  });
  it("só entrega o que cabe no tempo que resta", async () => {
    await enqueue("researcher.search", null, "google");
    expect(await claim(null, 10)).toBeNull();
    expect(await claim(null, 40)).toMatchObject({ kind: "researcher.search" });
  });
  it("tarefa interrompida é retomada; resultado atrasado não vale", async () => {
    await enqueue("analyst.analyze", ids.sorriso, account);
    const old = await claim();
    await db.exec("update agent_tasks set lease_until = now() - interval '1 minute'");
    const again = await claim();
    expect(again!.id).toBe(old!.id);
    expect(await finish(old, true)).toBe("stale");
    expect(await finish(again, true)).toBe("done");
  });
  it("alteração em campanha interrompida nunca é repetida sozinha", async () => {
    await enqueue("optimizer.execute", ids.sorriso, account);
    await claim();
    await db.exec("update agent_tasks set lease_until = now() - interval '1 minute'");
    expect(await claim()).toBeNull();
    expect(await tasks()).toMatchObject([{ status: "failed", error: expect.stringContaining("Confira o resultado") }]);
  });
});

describe("permissões", () => {
  it("cada agente só tem o que está na lista, e a tela não acrescenta", async () => {
    expect((await permit("analyst", "campaigns.change", true))?.message).toBe("Este agente nunca pode ter esta permissão");
    expect((await permit("intake", "leads.create", false))?.code).toBe("22023");
    expect((await owner.rpc("save_agent", { p_agent: "supervisor", p_mode: "off", p_max: 1 })).error?.code).toBe("22023");
  });
  it("permissão retirada bloqueia a tarefa e também o efeito direto no banco", async () => {
    const id = await enqueue("analyst.analyze", ids.sorriso, account);
    expect(await permit("analyst", "analysis.create", false)).toBeNull();
    expect(await runTask(id!)).toBeNull();
    expect(await tasks()).toMatchObject([{ status: "blocked", error: "O agente não tem permissão para isso" }]);
    const insert = (origin: string) => q("insert into campaign_analyses (client_id, ad_account_id, account_name, since, until, payload, origin) values ($1, $2, 'x', '2026-01-01', '2026-01-02', '{}', $3)", [ids.sorriso, account, origin]);
    await expect(insert("agent")).rejects.toThrow("não tem permissão");
    // A análise pedida por uma pessoa continua funcionando.
    await insert("person");
  });
  it("otimizador sem permissão não altera campanha nem chamado por fora da central", async () => {
    await q(`insert into optimizer_actions (client_id, ad_account_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency, before, after, details)
      values ($1, $2, 'pause_ad', 'ad', '6006', 'x', '8004', 'x', 'BRL', '{"status": "ACTIVE"}', '{"status": "PAUSED"}', '{}')`, [ids.sorriso, account]);
    await permit("optimizer", "campaigns.change", false);
    const go = (origin: string) => q("update optimizer_actions set status = 'executing', origin = $1", [origin]);
    await expect(go("autonomy")).rejects.toThrow("não tem permissão");
    await go("human");
  });
  it("sem permissão de agenda, o SDR passa a conversa para uma pessoa em vez de inventar", async () => {
    const id = await conversation("Tenho interesse");
    await answerProspects([id]);
    for (const text of ["não", "Sou eu, a dona"]) { await inbound(text); await answerProspects([id]); }
    await permit("sdr", "meetings.book", false);
    const count = sim.state.sent.length;
    await inbound("2");
    await answerProspects([id]);
    expect(await prospect(id)).toEqual({ status: "human", human_reason: "Quer marcar reunião: O agente não tem permissão para isso" });
    expect(sim.state.sent).toHaveLength(count);
    expect(await q("select a.id from crm_appointments a join prospects p on p.lead_id = a.lead_id")).toEqual([]);
  });
  it("só a agência vê a central, e só o dono muda agentes", async () => {
    for (const who of [USERS.sdr.email, USERS.viewer.email]) {
      const other = await login(who);
      expect((await other.from("agent_tasks").select("*")).data).toEqual([]);
      expect((await other.from("agents").select("*")).data).toEqual([]);
      for (const r of [await other.rpc("orchestrator_alerts"), await other.rpc("orchestrator_stop"), await other.rpc("orchestrator_report", { p_since: "2026-01-01", p_until: "2026-01-07" })]) expect(r.error?.code).toBe("42501");
    }
    expect((await admin.rpc("save_agent", { p_agent: "sdr", p_mode: "off", p_max: 1 })).error?.code).toBe("42501");
    expect((await admin.rpc("set_agent_permission", { p_agent: "sdr", p_capability: "messages.start", p_granted: false })).error?.code).toBe("42501");
    expect((await owner.rpc("agent_claim", {})).error?.code).toBe("42501");
    expect((await owner.from("agents").update({ mode: "off" }).eq("id", "sdr")).error?.code).toBe("42501");
  });
  it("nem o servidor apaga ou reescreve o diário", async () => {
    await enqueue("sdr.reply", null, "a");
    for (const sql of ["delete from agent_task_events", "update agent_task_events set detail = 'x'", "delete from agent_tasks", "update agent_tasks set status = 'done'"]) {
      await expect(runAs(db, { role: "service_role" }, (tx) => tx.query(sql))).rejects.toThrow("permission denied");
    }
  });
});

describe("autonomia e aprovação", () => {
  it("em aprovação, nada roda sem uma pessoa; aprovada, roda e fica registrada", async () => {
    await mode("analyst", "approval");
    await runOrchestrator();
    expect(await q("select id from campaign_analyses")).toEqual([]);
    const [waiting] = await tasks("agent = 'analyst'");
    expect(waiting.status).toBe("waiting");
    expect(await runTask(waiting.id)).toBeNull();
    expect((await admin.rpc("agent_decide", { p_task: waiting.id, p_approve: true, p_note: "ok" })).error).toBeNull();
    expect(await runTask(waiting.id)).toBe("done");
    expect(await q("select status, actor_id from agent_task_events where task_id = $1 order by id", [waiting.id])).toEqual([
      { status: "waiting", actor_id: null }, { status: "queued", actor_id: "00000000-0000-4000-8000-00000000000a" }, { status: "running", actor_id: null }, { status: "done", actor_id: null }]);
    expect((await owner.rpc("agent_decide", { p_task: waiting.id, p_approve: false })).error?.code).toBe("22023");
  });
  it("recusada não roda, e aprovação vence em 24 horas", async () => {
    await mode("analyst", "approval");
    const a = await enqueue("analyst.analyze", ids.sorriso, account);
    await owner.rpc("agent_decide", { p_task: a!, p_approve: false, p_note: "agora não" });
    expect(await runTask(a!)).toBeNull();
    const b = await enqueue("analyst.analyze", ids.sorriso, account);
    await db.query("update agent_tasks set created_at = now() - interval '25 hours' where id = $1", [b]);
    expect((await owner.rpc("agent_decide", { p_task: b!, p_approve: true })).error?.message).toContain("venceu");
    await claim();
    expect((await tasks(`id = '${b}'`))[0].status).toBe("expired");
  });
  it("limite diário do agente bloqueia o excesso", async () => {
    await mode("analyst", "auto", 1);
    await enqueue("analyst.analyze", ids.sorriso, account);
    await finish(await claim(), true);
    await enqueue("analyst.analyze", ids.sorriso, account);
    expect(await claim()).toBeNull();
    expect(await tasks("status = 'blocked'")).toMatchObject([{ error: expect.stringContaining("limite diário") }]);
  });
  it("repasse só entre agentes combinados; a análise não executa mudança", async () => {
    await enqueue("analyst.analyze", ids.sorriso, account);
    const t = await claim();
    await expect(q("select agent_hand_off($1, 'optimizer.execute')", [t!.id])).rejects.toThrow("Repasse não permitido");
    await q("select agent_hand_off($1, 'optimizer.evaluate')", [t!.id]);
    expect(await tasks("kind = 'optimizer.evaluate'")).toMatchObject([{ parent_id: t!.id, origin: "agent" }]);
  });
  it("parada geral para tudo, menos os leads; religar não religa os módulos", async () => {
    expect((await admin.rpc("orchestrator_stop")).error).toBeNull();
    await q("insert into responses (form_id, answers, status, completed_at) values ($1, '{}', 'completed', now())", [ids.form]);
    const { tasks: ran } = await runOrchestrator();
    expect(new Set(ran.map((t) => t.kind))).toEqual(new Set(["intake.process", "supervisor.report"]));
    expect(await q("select stopped_at is not null s from optimizer_global union all select stopped_at is not null from prospecting_settings")).toEqual([{ s: true }, { s: true }]);
    await owner.rpc("orchestrator_resume");
    expect(await q("select stopped_at is not null s from optimizer_global union all select stopped_at is not null from prospecting_settings")).toEqual([{ s: true }, { s: true }]);
    expect(await q("select action from audit_log where entity = 'orchestrator' order by id desc limit 2")).toEqual([{ action: "resume" }, { action: "stop" }]);
  });
});

describe("SDR pela central", () => {
  it("responde uma vez, e a tarefa não guarda dado pessoal", async () => {
    const id = await conversation("Tenho interesse");
    await answerProspects([id, id]);
    expect(sim.state.sent).toHaveLength(1);
    const [t] = await tasks("kind = 'sdr.reply'");
    expect(t).toMatchObject({ status: "done", subject: id });
    expect(JSON.stringify(await q("select * from agent_tasks t join agent_task_events e on e.task_id = t.id"))).not.toMatch(/98111|Bella|Ana/);
  });
  it("em aprovação, espera; mas PARAR vale na hora", async () => {
    await mode("sdr", "approval");
    const id = await conversation("Tenho interesse");
    await answerProspects([id]);
    expect(sim.state.sent).toEqual([]);
    expect((await prospect(id)).status).toBe("talking");
    await inbound("PARAR");
    await answerProspects([id]);
    expect((await prospect(id)).status).toBe("opted_out");
  });
  it("desligado, não envia e passa a conversa para uma pessoa", async () => {
    await mode("sdr", "off");
    const id = await conversation("Tenho interesse");
    await runOrchestrator();
    expect(sim.state.sent).toEqual([]);
    expect(await prospect(id)).toMatchObject({ status: "human", human_reason: expect.stringContaining("O agente está desligado") });
  });
  it("desligado, PARAR continua valendo", async () => {
    await mode("sdr", "off");
    const id = await conversation("PARAR");
    await answerProspects([id]);
    expect((await prospect(id)).status).toBe("opted_out");
  });
});

describe("falhas", () => {
  it("instabilidade da Meta tenta de novo; o motivo aparece", async () => {
    meta.state.failWith = { status: 400, code: 17 };
    const id = await enqueue("analyst.analyze", ids.sorriso, account);
    expect(await runTask(id!)).toBe("queued");
    expect((await tasks())[0].error).toContain("A Meta limitou as consultas");
    // Só volta depois da espera, e desiste na terceira.
    expect(await runTask(id!)).toBeNull();
    for (const expected of ["queued", "failed"]) {
      await db.exec("update agent_tasks set not_before = now()");
      expect(await runTask(id!)).toBe(expected);
    }
  });
  it("três falhas seguidas pausam o agente só naquele cliente, e retomar zera a conta", async () => {
    for (let i = 0; i < 3; i++) { await enqueue("optimizer.evaluate", ids.sorriso, account); await finish(await claim(), false); }
    expect(await alerts()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "client_paused", client_id: ids.sorriso, detail: "optimizer" }), expect.objectContaining({ kind: "task_failed", detail: "optimizer" })]));
    expect((await q<{ mode: string }>("select mode from agents where id = 'optimizer'"))[0].mode).toBe("auto");
    expect((await runOrchestrator()).tasks.map((t) => t.kind)).not.toContain("optimizer.evaluate");
    expect((await admin.rpc("set_agent_client_pause", { p_agent: "optimizer", p_client: ids.sorriso, p_paused: false })).error).toBeNull();
    await enqueue("optimizer.evaluate", ids.sorriso, account);
    await finish(await claim(), false);
    expect((await alerts()).map((a) => a.kind)).not.toContain("client_paused");
  });
  it("três falhas do SDR desligam o agente; religar é decisão do dono", async () => {
    for (let i = 0; i < 3; i++) { await enqueue("sdr.reply", null, `x${i}`); await finish(await claim(), false); }
    expect(await q("select mode, off_reason from agents where id = 'sdr'")).toEqual([{ mode: "off", off_reason: "Pausa automática: três falhas seguidas" }]);
    await mode("sdr", "auto");
    await enqueue("sdr.reply", null, "y");
    await finish(await claim(), false);
    expect((await q<{ mode: string }>("select mode from agents where id = 'sdr'"))[0].mode).toBe("auto");
  });
  it("rotina parada, conexão vencida e lead travado viram alerta", async () => {
    expect((await alerts()).map((a) => a.kind)).toContain("silent");
    await db.exec("update meta_connections set status = 'expired'; insert into private.crm_intake (response_id, attempts) values (gen_random_uuid(), 2)");
    await runOrchestrator();
    const kinds = (await alerts()).map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["meta_expired"]));
    expect(kinds).not.toContain("silent");
    await db.exec("delete from private.crm_intake where processed_at is null");
  });
  it("conta que mudou de cliente não é avaliada pela tarefa antiga", async () => {
    const id = await enqueue("analyst.analyze", ids.sorriso, account);
    await db.query("update ad_accounts set client_id = null where id = $1", [account]);
    expect(await runTask(id!)).toBe("failed");
    expect((await tasks())[0].error).toBe("A conta de anúncios não está mais ligada a este cliente");
    await db.query("update ad_accounts set client_id = $2 where id = $1", [account, ids.sorriso]);
  });
  it("repetir é decisão de uma pessoa", async () => {
    await enqueue("optimizer.execute", ids.sorriso, account);
    const t = await claim();
    await finish(t, false);
    expect((await admin.rpc("agent_retry", { p_task: t!.id })).error).toBeNull();
    expect((await tasks())[0]).toMatchObject({ status: "queued", decided_by: "00000000-0000-4000-8000-00000000000a" });
    expect((await admin.rpc("agent_cancel", { p_task: t!.id })).error).toBeNull();
    expect((await admin.rpc("agent_retry", { p_task: t!.id })).error?.code).toBe("22023");
  });
});

describe("relatório", () => {
  it("soma os módulos por cliente e não conta reunião cancelada", async () => {
    await runOrchestrator();
    const today = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    const load = async () => (await owner.rpc("orchestrator_report", { p_since: today, p_until: today })).data as { agents: { agent: string; done: number }[]; clients: { id: string; analyses: number; proposed: number; executed: number; meetings: number }[] };
    const report = await load();
    const client = report.clients.find((c) => c.id === ids.sorriso)!;
    expect(client).toMatchObject({ analyses: 1, executed: 0 });
    expect(client.proposed).toBe((await q("select id from optimizer_actions")).length);
    expect(report.agents.find((a) => a.agent === "optimizer")!.done).toBe(1);
    const [lead] = await q<{ id: string }>("select id from crm_leads where client_id = $1 limit 1", [ids.sorriso]);
    for (const status of ["scheduled", "canceled"]) await q("insert into crm_appointments (client_id, lead_id, title, starts_at, status) values ($1, $2, 'x', now() + interval '1 day', $3)", [ids.sorriso, lead.id, status]);
    expect((await load()).clients.find((c) => c.id === ids.sorriso)!.meetings).toBe(client.meetings + 1);
    expect((await owner.rpc("orchestrator_report", { p_since: "2024-01-01", p_until: today })).error?.code).toBe("22023");
  });
});

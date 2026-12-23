import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalDb } from "../../scripts/local-supabase/db.mjs";
import { createMetaServer, LOCAL_META, META_ACCOUNTS } from "../../scripts/local-supabase/meta.mjs";
import { LOCAL_PASSWORD, OPTIMIZER_RESULTS, seed, seedCampaignResults, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import { GET as cron } from "@/app/api/cron/orchestrator/route";
import { getMetaConfig } from "@/modules/ads/config";
import type { AdAccount } from "@/modules/ads/data";
import { authorizationUrl, completeAuthorization, createState, isWriteState } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import { evaluateAccount } from "@/modules/optimizer/evaluate";
import { executeAction, verifyAction } from "@/modules/optimizer/execute";
import { DEFAULT_SETTINGS } from "@/modules/optimizer/model";
import { runOrchestrator } from "@/modules/orchestrator/run";
import type { Database, Json } from "@/types/database";

/** Meta simulada, com escrita. Nenhuma campanha real é tocada. */
let db: PGlite;
let ids: Awaited<ReturnType<typeof seed>>;
let url: string;
const meta = createMetaServer({ demo: true, optimizer: true });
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
type Action = Database["public"]["Tables"]["optimizer_actions"]["Row"];
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const account = async () => (await q<AdAccount>("select * from ad_accounts where meta_account_id = $1", [META_ACCOUNTS.sorriso]))[0];
const actions = (where = "true") => q<Action>(`select * from optimizer_actions where ${where} order by created_at, kind`);
const get = async (id: string) => (await actions(`id = '${id}'`))[0];
const open = async (kind: string) => (await actions(`status = 'proposed' and kind = '${kind}'`))[0];
const evaluate = async () => evaluateAccount(await account(), "manual", USERS.owner.id);
const save = async (extra: Record<string, unknown> = {}) => (await owner.rpc("save_optimizer_settings", { p_client: ids.sorriso, p: { ...DEFAULT_SETTINGS, ...extra } as Json })).error;
const rule = async (campaign: string, extra: { blocked?: boolean; autonomy?: boolean; min?: number; max?: number } = {}) =>
  expect((await owner.rpc("save_optimizer_rule", { p_client: ids.sorriso, p_campaign: campaign, p_name: "x", p_blocked: extra.blocked ?? false, p_autonomy: extra.autonomy ?? false, p_min: extra.min ?? null, p_max: extra.max ?? null })).error).toBeNull();
const approve = async (id: string, who: Client = owner) => {
  const { error } = await who.rpc("optimizer_decide", { p_action: id, p_approve: true });
  return error ? { refused: error.message, code: error.code } : executeAction(id);
};
/** Um dia novo da central: sem as tarefas já feitas hoje. */
const runDaily = async () => {
  await db.exec("delete from agent_tasks");
  await runOrchestrator();
  const tasks = await q<{ kind: string; status: string; result: { executed?: number } }>("select kind, status, result from agent_tasks where agent = 'optimizer'");
  const count = (status: string) => tasks.filter((t) => t.kind === "optimizer.evaluate" && t.status === status).length;
  return { evaluated: count("done"), failed: count("failed"), executed: tasks.reduce((n, t) => n + (t.result.executed ?? 0), 0) };
};
const writes = () => meta.state.requests.filter((r) => r.method === "POST");

async function connect(write: boolean) {
  const config = getMetaConfig(process.env, "http://localhost:3100")!;
  const { state } = createState(USERS.owner.id, write);
  expect(isWriteState(state)).toBe(write);
  const page = await (await fetch(authorizationUrl(config, state))).text();
  const auth = await completeAuthorization(config, new URL(/href="([^"]+)">Continuar/.exec(page)![1].replaceAll("&amp;", "&")).searchParams.get("code")!, write);
  const { error } = await owner.rpc("save_meta_connection", {
    p_meta_user_id: auth.metaUserId, p_name: auth.name, p_expires_at: auth.expiresAt, p_ciphertext: sealToken(auth.token, config.tokenKey, auth.metaUserId),
    p_accounts: auth.accounts as unknown as Json, p_can_write: auth.canWrite,
  });
  expect(error).toBeNull();
}

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  await seedCampaignResults(db, ids, OPTIMIZER_RESULTS);
  await db.query("insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000009', 'gestor@nass.test')");
  passwords.set("00000000-0000-4000-8000-000000000009", LOCAL_PASSWORD);
  url = await listen(createSupabaseServer(db, { passwords }));
  for (const [k, v] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable, SUPABASE_SECRET_KEY: LOCAL_KEYS.secret, NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
    META_APP_ID: LOCAL_META.appId, META_APP_SECRET: LOCAL_META.appSecret, META_TOKEN_ENCRYPTION_KEY: LOCAL_META.tokenKey, META_LOCAL_SIMULATOR_URL: await listen(meta.server),
    META_WRITE_ENABLED: "true", CRON_SECRET: "segredo-de-teste-123",
  })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  owner = await login(USERS.owner.email);
  expect((await owner.rpc("add_member", { p_email: "gestor@nass.test", p_full_name: "Gestor", p_role: "traffic_manager", p_client_id: ids.sorriso })).error).toBeNull();
  await connect(true);
  await owner.from("ad_accounts").update({ client_id: ids.sorriso }).eq("meta_account_id", META_ACCOUNTS.sorriso);
}, 60_000);

beforeEach(async () => {
  await db.exec("delete from optimizer_actions; delete from optimizer_runs; delete from optimizer_settings; delete from optimizer_campaign_rules; update optimizer_global set stopped_at = null; update meta_connections set can_write = true, status = 'active'");
  Object.assign(meta.state, { permissions: ["ads_read", "ads_management"], failWith: null, loseReply: null, onWrite: null, requests: [] });
  Object.assign(meta.objectOf("6006")!, { status: "ACTIVE", effective_status: "ACTIVE" });
  Object.assign(meta.objectOf("6005")!, { status: "ACTIVE", effective_status: "ACTIVE" });
  meta.objectOf("8004")!.daily_budget = "5000";
  meta.objectOf("8005")!.daily_budget = "6000";
  expect(await save()).toBeNull();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("avaliação", () => {
  it("propõe a partir das três fontes, sem alterar nada na Meta", async () => {
    await rule("8004", { max: 7000 });
    await evaluate();
    const list = await actions();
    const kinds = list.map((a) => `${a.kind}:${a.object_id}`);
    expect(kinds).toEqual(expect.arrayContaining(["pause_ad:6006", "decrease_budget:8005", "increase_budget:8004", "new_creative:6007", "ab_test:7005", "lead_quality:8005", "improve:6002"]));
    expect(list.every((a) => a.status === "proposed")).toBe(true);
    expect(list.find((a) => a.kind === "pause_ad")!.details).toMatchObject({ confidence: "high" });
    expect(writes()).toEqual([]);
    expect(meta.state.requests.every((r) => !r.search.includes("EAA"))).toBe(true);
  });
  it("avaliar de novo não repete propostas; a que perdeu o sentido vence", async () => {
    await evaluate();
    const before = (await actions()).length;
    await evaluate();
    expect(await actions()).toHaveLength(before);
    meta.objectOf("8005")!.daily_budget = "9000";
    await evaluate();
    expect((await actions("kind = 'decrease_budget'")).map((a) => [a.status, a.after])).toEqual([["expired", { daily_budget: 4800 }], ["proposed", { daily_budget: 7200 }]]);
  });
  it("recusada não volta no dia seguinte", async () => {
    await evaluate();
    const a = await open("pause_ad");
    expect((await owner.rpc("optimizer_decide", { p_action: a.id, p_approve: false, p_note: "É campanha de marca" })).data).toBe("rejected");
    await evaluate();
    expect(await actions("kind = 'pause_ad'")).toHaveLength(1);
    expect(await get(a.id)).toMatchObject({ status: "rejected", note: "É campanha de marca", decided_by: USERS.owner.id });
    expect(writes()).toEqual([]);
  });
});

describe("aprovação", () => {
  it("altera só o que foi aprovado e guarda antes, depois, quem e cada passo", async () => {
    await evaluate();
    const a = await open("decrease_budget");
    const gestor = await login("gestor@nass.test");
    expect(await approve(a.id, gestor)).toEqual({ status: "executed", error: null });
    expect(meta.objectOf("8005")!.daily_budget).toBe("4800");
    expect(writes().map((w) => [w.path, new URLSearchParams(w.body).get("daily_budget")])).toEqual([["8005", "4800"]]);
    expect(await get(a.id)).toMatchObject({ before: { daily_budget: 6000 }, observed: { daily_budget: 6000 }, result: { daily_budget: 4800 }, origin: "human", decided_by: "00000000-0000-4000-8000-000000000009" });
    const events = await q<{ status: string; actor_id: string | null }>("select status, actor_id from optimizer_events where action_id = $1 order by id", [a.id]);
    expect(events.map((e) => e.status)).toEqual(["proposed", "executing", "executed"]);
    expect(events[1].actor_id).toBe("00000000-0000-4000-8000-000000000009");
    // Clicar duas vezes não envia duas vezes.
    expect(await approve(a.id)).toMatchObject({ code: "22023" });
    expect(writes()).toHaveLength(1);
  });
  it("duas aprovações ao mesmo tempo resultam em um envio", async () => {
    await evaluate();
    const a = await open("pause_ad");
    const results = await Promise.all([approve(a.id), approve(a.id)]);
    expect(results.filter((r) => "status" in r && r.status === "executed")).toHaveLength(1);
    expect(writes()).toHaveLength(1);
  });
  it("não envia se o valor mudou na Meta, se é o último ativo ou se passa do limite da conta", async () => {
    await rule("8004", { max: 7000 });
    await evaluate();
    meta.objectOf("8005")!.daily_budget = "7000";
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ status: "failed", error: expect.stringContaining("mudou na Meta") });
    Object.assign(meta.objectOf("6005")!, { status: "PAUSED", effective_status: "PAUSED" });
    expect(await approve((await open("pause_ad")).id)).toMatchObject({ status: "failed", error: expect.stringContaining("único ativo") });
    meta.objectOf("8005")!.daily_budget = "6000";
    await db.exec("delete from optimizer_actions");
    await evaluate();
    // O aumento depende da redução: sozinho, não passa.
    expect(await approve((await open("increase_budget")).id)).toMatchObject({ refused: expect.stringContaining("primeiro a redução") });
    expect(writes()).toEqual([]);
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ status: "executed" });
    await save({ max_account_daily: 15_000 });
    expect(await approve((await open("increase_budget")).id)).toMatchObject({ status: "failed", error: expect.stringContaining("limite diário") });
    expect(writes()).toHaveLength(1);
  });
  it("redistribuição: reduz uma, aumenta a outra e o total não cresce", async () => {
    await rule("8004", { max: 7000 });
    await evaluate();
    for (const kind of ["decrease_budget", "increase_budget"]) expect(await approve((await open(kind)).id)).toMatchObject({ status: "executed" });
    expect([meta.objectOf("8005")!.daily_budget, meta.objectOf("8004")!.daily_budget]).toEqual(["4800", "6000"]);
  });
});

describe("travas do banco", () => {
  const refuse = async (kind: string, text: string) => {
    expect(await approve((await open(kind)).id)).toMatchObject({ code: "22023", refused: expect.stringContaining(text) });
    expect((await open(kind)).status).toBe("proposed");
    expect(writes()).toEqual([]);
  };
  beforeEach(async () => { await rule("8004", { max: 7000 }); await evaluate(); });

  it("modo observação, campanha protegida, conexão de leitura e proposta vencida", async () => {
    await save({ mode: "observe" });
    await refuse("pause_ad", "Observação");
    await save();
    await rule("8004", { blocked: true });
    await refuse("pause_ad", "protegida");
    await rule("8004", { max: 7000 });
    await db.exec("update meta_connections set can_write = false");
    await refuse("pause_ad", "só de leitura");
    await db.exec("update meta_connections set can_write = true");
    await db.exec("update optimizer_actions set expires_at = now() - interval '1 minute'");
    await refuse("pause_ad", "venceu");
  });
  it("limites de valor valem na hora de aprovar, mesmo que a regra tenha mudado depois", async () => {
    await save({ max_change_pct: 10 });
    await refuse("decrease_budget", "10%");
    await save();
    await rule("8005", { min: 5500 });
    await refuse("decrease_budget", "mínimo");
    await rule("8004", { max: 5200 });
    await refuse("increase_budget", "máximo");
    await rule("8004");
    await refuse("increase_budget", "Defina o orçamento máximo");
  });
  it("limite diário e espera entre alterações", async () => {
    await save({ max_actions_per_day: 1 });
    expect(await approve((await open("pause_ad")).id)).toMatchObject({ status: "executed" });
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ refused: expect.stringContaining("1 alterações por dia") });
    await save();
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ status: "executed" });
    // A campanha continua ruim, mas a proposta não volta durante a espera.
    await evaluate();
    expect(await open("decrease_budget")).toBeUndefined();
    await db.query("insert into optimizer_actions (client_id, ad_account_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency, before, after, details) values ($1, $2, 'decrease_budget', 'campaign', '8005', 'x', '8005', 'x', 'BRL', '{\"daily_budget\": 4800}', '{\"daily_budget\": 4000}', '{}')", [ids.sorriso, (await account()).id]);
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ refused: expect.stringContaining("menos de 72 horas") });
  });
  it("parada de emergência: do cliente, geral e no último instante", async () => {
    const gestor = await login("gestor@nass.test");
    expect((await gestor.rpc("optimizer_stop", { p_client: ids.sorriso, p_reason: "teste" })).error).toBeNull();
    await refuse("pause_ad", "deste cliente");
    // Quem para não é necessariamente quem pode religar.
    expect((await gestor.rpc("optimizer_resume", { p_client: ids.sorriso })).error?.code).toBe("42501");
    expect((await gestor.rpc("optimizer_stop")).error?.code).toBe("42501");
    expect((await owner.rpc("optimizer_resume", { p_client: ids.sorriso })).error).toBeNull();
    await owner.rpc("optimizer_stop");
    await refuse("pause_ad", "geral");
    await owner.rpc("optimizer_resume");
    const a = await open("pause_ad");
    await owner.rpc("optimizer_decide", { p_action: a.id, p_approve: true });
    await owner.rpc("optimizer_stop", { p_client: ids.sorriso });
    expect(await executeAction(a.id)).toMatchObject({ status: "failed", error: expect.stringContaining("emergência") });
    expect(writes()).toEqual([]);
  });
  it("sem a chave da hospedagem nada sai, mesmo aprovado", async () => {
    vi.stubEnv("META_WRITE_ENABLED", "");
    expect(await approve((await open("pause_ad")).id)).toMatchObject({ status: "failed", error: expect.stringContaining("hospedagem") });
    vi.stubEnv("META_WRITE_ENABLED", "true");
    expect(writes()).toEqual([]);
  });
  it("cliente e atendimento não veem nem decidem; ninguém forja, altera ou apaga registros", async () => {
    const a = await open("pause_ad");
    for (const email of [USERS.viewer.email, USERS.sdr.email]) {
      const who = await login(email);
      for (const table of ["optimizer_actions", "optimizer_events", "optimizer_settings", "optimizer_runs"] as const) expect((await who.from(table).select("*")).data, `${email} ${table}`).toEqual([]);
      expect(await approve(a.id, who)).toMatchObject({ code: "42501" });
      expect((await who.rpc("optimizer_stop", { p_client: ids.sorriso })).error?.code).toBe("42501");
    }
    const gestor = await login("gestor@nass.test");
    expect((await gestor.rpc("save_optimizer_settings", { p_client: ids.sorriso, p: DEFAULT_SETTINGS as unknown as Json })).error?.code).toBe("42501");
    const admin = createClient<Database>(url, LOCAL_KEYS.secret, { auth: { persistSession: false } });
    for (const who of [owner, admin]) {
      expect((await who.from("optimizer_actions").update({ status: "executing" }).eq("id", a.id)).error?.code).toBe("42501");
      expect((await who.from("optimizer_events").delete().gt("id", 0)).error?.code).toBe("42501");
      expect((await who.from("optimizer_settings").update({ mode: "autonomy" }).eq("client_id", ids.sorriso)).error?.code).toBe("42501");
    }
    for (const fn of ["optimizer_claim_autonomous", "optimizer_still_allowed"] as const) expect((await owner.rpc(fn, { p_action: a.id })).error?.code).toBe("42501");
    await expect(db.query("update optimizer_actions set after = '{\"status\": \"PAUSED\"}', object_id = '6005' where id = $1", [a.id])).rejects.toThrow("não pode ser alterada");
  });
});

describe("falhas da Meta", () => {
  beforeEach(evaluate);
  it("resposta perdida, mas aplicada: confere pela leitura e não reenvia", async () => {
    meta.state.loseReply = "applied";
    expect(await approve((await open("pause_ad")).id)).toEqual({ status: "executed", error: null });
    expect(writes()).toHaveLength(1);
  });
  it("sem confirmação: bloqueia novas ações até conferir", async () => {
    meta.state.loseReply = "ignored";
    const a = await open("pause_ad");
    expect(await approve(a.id)).toMatchObject({ status: "uncertain" });
    meta.state.loseReply = null;
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ refused: expect.stringContaining("sem confirmação") });
    expect(await verifyAction(a.id)).toMatchObject({ status: "uncertain" });
    expect(await verifyAction(a.id, Date.now() + 180_000)).toMatchObject({ status: "failed", error: expect.stringContaining("não aplicou") });
    expect(await approve((await open("decrease_budget")).id)).toMatchObject({ status: "executed" });
  });
  it("recusa da Meta: nada mudou, e fica registrado", async () => {
    meta.state.onWrite = null;
    const a = await open("pause_ad");
    await owner.rpc("optimizer_decide", { p_action: a.id, p_approve: true });
    meta.state.permissions = ["ads_read"];
    expect(await executeAction(a.id)).toMatchObject({ status: "failed", error: expect.stringContaining("não permitiu") });
    expect(meta.objectOf("6006")!.status).toBe("ACTIVE");
  });
});

describe("desfazer", () => {
  const undo = async (id: string) => {
    const { data, error } = await owner.rpc("optimizer_undo", { p_action: id });
    return error ? { refused: error.message } : executeAction(data!);
  };
  it("volta ao valor anterior, uma única vez", async () => {
    await evaluate();
    const a = await open("decrease_budget");
    await approve(a.id);
    expect(await undo(a.id)).toEqual({ status: "executed", error: null });
    expect(meta.objectOf("8005")!.daily_budget).toBe("6000");
    expect((await get(a.id)).status).toBe("undone");
    expect(await undo(a.id)).toMatchObject({ refused: expect.stringContaining("não pode ser desfeita") });
    // Desfeita não é convite para propor de novo no dia seguinte.
    await evaluate();
    expect(await open("decrease_budget")).toBeUndefined();
  });
  it("não sobrescreve uma mudança feita por outra pessoa na Meta", async () => {
    await evaluate();
    const a = await open("decrease_budget");
    await approve(a.id);
    meta.objectOf("8005")!.daily_budget = "9000";
    expect(await undo(a.id)).toMatchObject({ status: "failed", error: expect.stringContaining("mudou na Meta") });
    expect(meta.objectOf("8005")!.daily_budget).toBe("9000");
    expect((await get(a.id)).status).toBe("executed");
  });
  it("não funciona durante a parada de emergência", async () => {
    await evaluate();
    const a = await open("pause_ad");
    await approve(a.id);
    await owner.rpc("optimizer_stop", { p_client: ids.sorriso });
    expect(await undo(a.id)).toMatchObject({ refused: expect.stringContaining("emergência") });
    expect(await actions("kind = 'undo'")).toEqual([]);
  });
});

describe("autonomia limitada", () => {
  const history = async (kind: string, total: number, days: number, status = "executed") => {
    for (let i = 0; i < total; i++) {
      await db.query(
        `insert into optimizer_actions (client_id, ad_account_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency, before, after, details, status, origin, decided_at, finished_at)
         values ($1, $2, $3, 'ad', $4, 'x', '999', 'x', 'BRL', '{"status": "ACTIVE"}', '{"status": "PAUSED"}', '{}', $5, 'human', now() - make_interval(days => $6::int), now())`,
        [ids.sorriso, (await account()).id, kind, String(5000 + i), status, days],
      );
    }
  };
  const autonomy = { mode: "autonomy", autonomy_actions: ["pause_ad"] };

  it("só liga depois de validada, por tipo de ação", async () => {
    expect(await save(autonomy)).toMatchObject({ message: expect.stringContaining("não foi validado") });
    await history("pause_ad", 5, 3);
    expect((await save(autonomy))?.code).toBe("22023");
    await db.exec("delete from optimizer_actions");
    await history("pause_ad", 3, 20);
    await history("pause_ad", 2, 20, "rejected");
    expect((await save(autonomy))?.code).toBe("22023");
    await db.exec("delete from optimizer_actions");
    await history("pause_ad", 5, 20);
    expect(await save({ mode: "autonomy", autonomy_actions: ["pause_ad", "decrease_budget"] })).toMatchObject({ code: "22023" });
    expect((await save({ mode: "autonomy" }))?.code).toBe("22023");
    expect(await save({ mode: "autonomy", autonomy_actions: ["increase_budget"] })).not.toBeNull();
    expect(await save(autonomy)).toBeNull();
  });

  it("executa só o tipo e a campanha autorizados; o resto espera uma pessoa", async () => {
    await history("pause_ad", 5, 20);
    await save(autonomy);
    await rule("8004", { max: 7000 });
    expect(await runDaily()).toEqual({ evaluated: 1, failed: 0, executed: 0 });
    expect(writes()).toEqual([]);
    await rule("8004", { max: 7000, autonomy: true });
    await rule("8005", { autonomy: true });
    expect(await runDaily()).toEqual({ evaluated: 1, failed: 0, executed: 1 });
    expect(writes().map((w) => w.path)).toEqual(["6006"]);
    expect((await actions("origin = 'autonomy'"))[0]).toMatchObject({ kind: "pause_ad", status: "executed", decided_by: null });
    expect((await open("increase_budget")).status).toBe("proposed");
    expect((await open("decrease_budget")).status).toBe("proposed");
    // Rodar de novo não repete.
    await runDaily();
    expect(writes()).toHaveLength(1);

    // Desfazer uma ação automática devolve o cliente à aprovação humana.
    const [auto] = await actions("origin = 'autonomy'");
    const { data } = await owner.rpc("optimizer_undo", { p_action: auto.id });
    expect(await executeAction(data!)).toMatchObject({ status: "executed" });
    expect((await q<{ mode: string }>("select mode from optimizer_settings"))[0].mode).toBe("approval");
  });

  it("parada geral interrompe, e religar não religa a autonomia", async () => {
    await history("pause_ad", 5, 20);
    await save(autonomy);
    await rule("8004", { autonomy: true });
    await owner.rpc("optimizer_stop");
    await runDaily();
    expect(writes()).toEqual([]);
    await owner.rpc("optimizer_resume");
    await runDaily();
    expect(writes()).toEqual([]);
  });

  it("a rotina diária exige o segredo", async () => {
    await db.exec("delete from agent_tasks");
    const call = (value?: string) => cron(new Request("http://x/api/cron/orchestrator", { headers: value ? { authorization: value } : {} }));
    expect((await call()).status).toBe(404);
    expect((await call("Bearer errado")).status).toBe(404);
    const ok = await call("Bearer segredo-de-teste-123");
    expect(ok.status).toBe(200);
    expect((await ok.json()).tasks).toContainEqual({ kind: "optimizer.evaluate", status: "done" });
  });
});

describe("conexão", () => {
  it("leitura não aceita edição escondida; edição exige a permissão", async () => {
    await expect(connect(false)).rejects.toMatchObject({ kind: "write_permission" });
    meta.state.permissions = ["ads_read"];
    await connect(false);
    expect((await q<{ can_write: boolean }>("select can_write from meta_connections"))[0].can_write).toBe(false);
  });
});

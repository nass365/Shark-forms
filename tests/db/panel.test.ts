import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalDb } from "../../scripts/local-supabase/db.mjs";
import { createMetaServer, LOCAL_META, META_ACCOUNTS } from "../../scripts/local-supabase/meta.mjs";
import { LOCAL_PASSWORD, seed, seedCampaignResults, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import type { MemberSession, Permission } from "@/lib/auth";
import { APP_TIME_ZONE } from "@/lib/format";
import { getMetaConfig } from "@/modules/ads/config";
import { dateRange, todayIn } from "@/modules/ads/filters";
import { authorizationUrl, completeAuthorization, createState } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import { runAnalysis } from "@/modules/analysis/data";
import type { AnalysisResult } from "@/modules/analysis/engine";
import { getAgencyPanel, getClientPanel, getOptimizationPanel } from "@/modules/panel/data";
import { costPer, type AgencyNumbers, type ClientNumbers } from "@/modules/panel/metrics";
import type { Database, Json } from "@/types/database";

/** Meta simulada e banco em memória. Nada sai deste computador. */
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
const anonymous = () => createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
async function login(email: string) {
  const supabase = anonymous();
  const { error } = await supabase.auth.signInWithPassword({ email, password: LOCAL_PASSWORD });
  if (error) throw error;
  return supabase;
}
/** A mesma sessão que as páginas montam, com o acesso lido do banco. */
async function sessionOf(email: string) {
  const supabase = await login(email);
  const { data, error } = await supabase.rpc("my_access");
  if (error) throw error;
  const access = data.map((r) => ({ clientId: r.client_id, kind: r.kind, name: r.name, slug: r.slug, status: r.status, role: r.role, permissions: r.permissions as Permission[] }));
  return { supabase, access, user: { id: "", email }, isAgency: true, agencyRole: null } as unknown as MemberSession;
}
const inClient = (session: MemberSession, id: string) => {
  const client = session.access.find((c) => c.clientId === id)!;
  return { ...session, client, can: (p: Permission) => client.permissions.includes(p) };
};
const period = { period: "30d" } as const;
const range = { p_since: dateRange(period, todayIn(APP_TIME_ZONE)).since, p_until: todayIn(APP_TIME_ZONE) };
let owner: MemberSession;
let viewer: MemberSession;
let sdr: MemberSession;

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  await seedCampaignResults(db, ids);
  url = await listen(createSupabaseServer(db, { passwords }));
  for (const [k, v] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable, SUPABASE_SECRET_KEY: LOCAL_KEYS.secret, NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
    META_APP_ID: LOCAL_META.appId, META_APP_SECRET: LOCAL_META.appSecret, META_TOKEN_ENCRYPTION_KEY: LOCAL_META.tokenKey, META_LOCAL_SIMULATOR_URL: await listen(meta.server),
  })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  [owner, viewer, sdr] = await Promise.all([USERS.owner.email, USERS.viewer.email, USERS.sdr.email].map(sessionOf));
  const config = getMetaConfig(process.env, "http://localhost:3100")!;
  const page = await (await fetch(authorizationUrl(config, createState(USERS.owner.id).state))).text();
  const auth = await completeAuthorization(config, new URL(/href="([^"]+)">Continuar/.exec(page)![1].replaceAll("&amp;", "&")).searchParams.get("code")!);
  expect((await owner.supabase.rpc("save_meta_connection", { p_meta_user_id: auth.metaUserId, p_name: auth.name, p_expires_at: auth.expiresAt, p_ciphertext: sealToken(auth.token, config.tokenKey, auth.metaUserId), p_accounts: auth.accounts as unknown as Json, p_can_write: false })).error).toBeNull();
  await db.query("update ad_accounts set client_id = $1 where meta_account_id = $2", [ids.sorriso, META_ACCOUNTS.sorriso]);
  await db.query("update ad_accounts set client_id = $1 where meta_account_id = $2", [ids.vida, META_ACCOUNTS.vida]);
}, 60_000);
beforeEach(async () => {
  await db.exec("delete from meta_cache; delete from prospects; update meta_connections set status = 'active'");
  Object.assign(meta.state, { failWith: null, requests: [] });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("números", () => {
  it("custos iguais aos da aba Análise", async () => {
    const session = inClient(owner, ids.sorriso);
    const panel = await getClientPanel(session, period);
    const id = await runAnalysis({ ...session, user: { id: USERS.owner.id, email: null } }, panel.accounts[0], period);
    const { totals } = (await db.query<{ payload: AnalysisResult }>("select payload from campaign_analyses where id = $1", [id])).rows[0].payload;
    const [mine] = panel.ads.totals;
    expect(mine).toMatchObject({ leads: totals.leads, qualified: totals.qualified, metaLeads: totals.metaLeads });
    expect(mine.leads).toBeGreaterThan(0);
    expect(costPer(mine.spend, mine.leads)).toBeCloseTo(totals.cpl!);
    expect(costPer(mine.spend, mine.qualified)).toBeCloseTo(totals.costPerQualified!);
  });

  it("o total da agência é a soma dos clientes, sem o comercial da NASS", async () => {
    const { numbers, clients, ads } = await getAgencyPanel(owner, period);
    expect(clients.map((c) => c.name).sort()).toEqual(["Clínica Sorriso", "Estética Vida"]);
    expect(ads.accounts).toBe(2);
    expect(ads.totals[0].spend).toBeCloseTo(clients.reduce((t, c) => t + c.ads.totals[0].spend, 0));
    const [{ n }] = (await db.query<{ n: number }>("select count(*)::int n from crm_leads where client_id <> $1", [ids.nass])).rows;
    expect(numbers.clients.reduce((t, c) => t + c.leads, 0)).toBe(n);
    for (const c of numbers.clients) expect(c.days.reduce((t, d) => t + d.leads, 0)).toBe(c.leads);
  });

  it("conta lead pelo dia de Brasília e deixa o resto de fora", async () => {
    await db.query("insert into crm_leads (client_id, name, phone, source, created_at) values ($1, 'Virada', '+5519955559999', 'manual', '2026-01-02T01:30:00Z')", [ids.vida]);
    const on = async (d: string) => ((await owner.supabase.rpc("client_panel", { p_client: ids.vida, p_since: d, p_until: d })).data as unknown as ClientNumbers).leads;
    expect([await on("2026-01-01"), await on("2026-01-02")]).toEqual([1, 0]);
  });

  it("conta fora do ar sai da soma e aparece no aviso", async () => {
    Object.assign(meta.state, { failWith: { status: 400, code: 4 } });
    const { ads, clients } = await getAgencyPanel(owner, period);
    expect(ads.problems.map((p) => p.kind)).toEqual(["rate_limit", "rate_limit"]);
    expect(ads.totals).toEqual([]);
    expect(clients.every((c) => c.numbers.leads > 0)).toBe(true);
  });

  it("reaproveita os dados da Meta por uma hora", async () => {
    await getAgencyPanel(owner, period);
    await db.exec("update meta_cache set fetched_at = now() - interval '50 minutes'");
    meta.state.requests = [];
    await getAgencyPanel(owner, period);
    expect(meta.state.requests).toHaveLength(0);
    await db.exec("update meta_cache set fetched_at = now() - interval '61 minutes'");
    await getAgencyPanel(owner, period);
    expect(meta.state.requests.length).toBeGreaterThan(0);
  });

  it("separa até onde cada clínica chegou do trabalho feito no período", async () => {
    await db.exec(`
      insert into prospects (place_id, status, created_at, qualified_at, contacted_at) values
        ('a', 'found', now(), null, null), ('b', 'qualified', now(), now(), null), ('c', 'talking', now(), now(), now()), ('d', 'talking', now(), now(), now()), ('antiga', 'talking', now() - interval '90 days', now(), now());
      insert into prospect_messages (prospect_id, direction, channel, kind, body, status, intent)
        select id, 'out', 'phone', 'call', 'x', 'done', case place_id when 'c' then 'no_answer' else 'whatsapp' end from prospects where place_id in ('c', 'd');
      insert into prospect_messages (prospect_id, direction, channel, kind, body, status) select id, 'in', 'whatsapp', 'inbound', 'oi', 'received' from prospects where place_id = 'antiga';
      insert into prospect_messages (prospect_id, direction, channel, kind, body, status) select id, 'out', 'whatsapp', 'first', 'x', 'failed' from prospects where place_id = 'b'`);
    const lead = (await db.query<{ id: string }>("select id from crm_leads where client_id = $1 limit 1", [ids.nass])).rows[0].id;
    await db.query("update prospects set lead_id = $1 where place_id = 'd'", [lead]);
    await db.query("insert into crm_appointments (client_id, lead_id, title, starts_at) values ($1, $2, 'Reunião', now() + interval '2 days')", [ids.nass, lead]);
    const { data } = await owner.supabase.rpc("agency_panel", range);
    const { clinics, activity, commercial_meetings } = data as unknown as AgencyNumbers;
    expect(clinics).toEqual({ found: 4, qualified: 3, contacted: 2, replied: 1, meetings: 1, won: 0 });
    expect(activity).toEqual({ contacts: 2, replies: 2, meetings: 1 });
    expect(commercial_meetings).toBe(1);
  });
});

describe("acesso", () => {
  it("o painel da agência é só da agência", async () => {
    for (const client of [viewer.supabase, sdr.supabase, anonymous()]) {
      const { data, error } = await client.rpc("agency_panel", range);
      expect(data).toBeNull();
      expect(error?.code).toBe("42501");
    }
  });
  it("cada pessoa só abre o resumo do próprio cliente", async () => {
    for (const client of [viewer.supabase, sdr.supabase]) {
      expect((await client.rpc("client_panel", { p_client: ids.sorriso, ...range })).error).toBeNull();
      for (const other of [ids.vida, ids.nass]) expect((await client.rpc("client_panel", { p_client: other, ...range })).error?.code).toBe("42501");
    }
    expect((await anonymous().rpc("client_panel", { p_client: ids.sorriso, ...range })).error?.code).toBe("42501");
  });
  it("o cliente vê os próprios custos; o atendimento não vê nada de anúncios", async () => {
    expect((await getClientPanel(inClient(viewer, ids.sorriso), period)).ads.totals[0].spend).toBeGreaterThan(0);
    meta.state.requests = [];
    const panel = await getClientPanel(inClient(sdr, ids.sorriso), period);
    expect(panel.numbers.leads).toBeGreaterThan(0);
    expect([panel.numbers.funnel, panel.ads.totals, panel.accounts, meta.state.requests]).toEqual([null, [], [], []]);
  });
  it("recusa período invertido ou longo demais", async () => {
    for (const p of [{ p_since: "2026-02-01", p_until: "2026-01-01" }, { p_since: "2020-01-01", p_until: "2026-01-01" }]) {
      expect((await owner.supabase.rpc("agency_panel", p)).error?.code).toBe("22023");
      expect((await owner.supabase.rpc("client_panel", { p_client: ids.vida, ...p })).error?.code).toBe("22023");
    }
  });
});

it("separa o que precisa de aprovação do que é só conselho", async () => {
  const action = (kind: string, object: string, change: string, status = "proposed") => db.query(
    `insert into optimizer_actions (client_id, kind, level, object_id, object_name, campaign_id, campaign_name, currency, before, after, details, status, decided_at)
     values ($1, $2, 'campaign', $3, 'C', $3, 'C', 'BRL', ${change}, '{"reason": "teste"}', $4, case when $4 <> 'proposed' then now() end)`, [ids.sorriso, kind, object, status]);
  const lower = `'{"daily_budget": 8000}', '{"daily_budget": 6000}'`;
  await action("decrease_budget", "1", lower);
  await action("ab_test", "2", "null, null");
  await action("decrease_budget", "3", lower, "executed");
  const data = await getOptimizationPanel(owner, range.p_since, range.p_until);
  expect([data.approvals.map((a) => a.object_id), data.advice.map((a) => a.object_id), data.history.map((a) => a.object_id), data.executed]).toEqual([["1"], ["2"], ["3"], 1]);
});

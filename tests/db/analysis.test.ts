import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLocalDb } from "../../scripts/local-supabase/db.mjs";
import { createMetaServer, LOCAL_META, META_ACCOUNTS } from "../../scripts/local-supabase/meta.mjs";
import { LOCAL_PASSWORD, seed, seedCampaignResults, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import type { ClientSession } from "@/lib/auth";
import { getMetaConfig } from "@/modules/ads/config";
import { listClientAdAccounts } from "@/modules/ads/data";
import { authorizationUrl, completeAuthorization, createState } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import { getAnalysis, listAnalyses, runAnalysis } from "@/modules/analysis/data";
import type { Funnel } from "@/modules/analysis/match";
import type { Database, Json } from "@/types/database";

/** Meta simulada + visitas + CRM, até a análise gravada. Nenhum dado real. */
let db: PGlite;
let ids: Awaited<ReturnType<typeof seed>>;
let url: string;
const servers: Server[] = [];
const TZ = "America/Sao_Paulo";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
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
const sessionOf = (supabase: Client, clientId: string) => ({ supabase, client: { clientId }, user: { id: USERS.owner.id } }) as unknown as ClientSession;
const funnelArgs = (client: string) => ({ p_client: client, p_since: day(-40), p_until: day(1), p_tz: TZ });
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  await seedCampaignResults(db, ids);
  await db.query("insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000009', 'gestor@nass.test')");
  passwords.set("00000000-0000-4000-8000-000000000009", LOCAL_PASSWORD);
  url = await listen(createSupabaseServer(db, { passwords }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", LOCAL_KEYS.publishable);
  vi.stubEnv("SUPABASE_SECRET_KEY", LOCAL_KEYS.secret);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3100");
  vi.stubEnv("META_APP_ID", LOCAL_META.appId);
  vi.stubEnv("META_APP_SECRET", LOCAL_META.appSecret);
  vi.stubEnv("META_TOKEN_ENCRYPTION_KEY", LOCAL_META.tokenKey);
  vi.stubEnv("META_LOCAL_SIMULATOR_URL", await listen(createMetaServer({ demo: true }).server));

  const owner = await login(USERS.owner.email);
  expect((await owner.rpc("add_member", { p_email: "gestor@nass.test", p_full_name: "Gestor", p_role: "traffic_manager", p_client_id: ids.sorriso })).error).toBeNull();
  const config = getMetaConfig(process.env, "http://localhost:3100")!;
  const page = await (await fetch(authorizationUrl(config, createState("x").state))).text();
  const auth = await completeAuthorization(config, new URL(/href="([^"]+)">Continuar/.exec(page)![1].replaceAll("&amp;", "&")).searchParams.get("code")!);
  await owner.rpc("save_meta_connection", { p_meta_user_id: auth.metaUserId, p_name: auth.name, p_expires_at: auth.expiresAt, p_ciphertext: sealToken(auth.token, config.tokenKey, auth.metaUserId), p_accounts: auth.accounts as unknown as Json });
  await owner.from("ad_accounts").update({ client_id: ids.sorriso }).eq("meta_account_id", META_ACCOUNTS.sorriso);
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("lead qualificado", () => {
  const stage = async (name: string) => (await one<{ id: string }>("select id from crm_stages where client_id = $1 and name = $2", [ids.sorriso, name])).id;
  const lead = async () => (await one<{ id: string }>("select id from crm_leads where client_id = $1 and name = 'Ana Souza'", [ids.sorriso])).id;
  const move = async (name: string) => {
    await db.query("update crm_leads set stage_id = $1 where id = $2", [await stage(name), await lead()]);
    return (await one<{ q: Date | null }>("select qualified_at q from crm_leads where id = $1", [await lead()])).q;
  };
  it("continua contando depois de perdido; voltar etapa desfaz; perder sem qualificar não conta", async () => {
    expect(await move("Em contato")).toBeNull();
    const first = await move("Qualificado");
    expect(first).not.toBeNull();
    expect(await move("Perdido")).toEqual(first);
    expect(await move("Novo")).toBeNull();
    expect(await move("Perdido")).toBeNull();
    expect(await move("Convertido")).not.toBeNull();
    expect(await move("Novo")).toBeNull();
  });
  it("mudar a marca da etapa recalcula quem está nela; etapa final não aceita marca", async () => {
    await move("Em contato");
    await db.query("update crm_stages set is_qualified = true where id = $1", [await stage("Em contato")]);
    expect((await one<{ q: Date | null }>("select qualified_at q from crm_leads where id = $1", [await lead()])).q).not.toBeNull();
    await db.query("update crm_stages set is_qualified = false where id = $1", [await stage("Em contato")]);
    expect((await one<{ q: Date | null }>("select qualified_at q from crm_leads where id = $1", [await lead()])).q).toBeNull();
    await expect(db.query("update crm_stages set is_qualified = true where kind = 'lost'")).rejects.toMatchObject({ code: "23514" });
    await move("Novo");
  });
});

describe("cruzamento", () => {
  it("guarda o ID da campanha que veio no link", async () => {
    await db.query("insert into responses (form_id, answers, metadata, status, completed_at) values ($1, $2, $3, 'completed', now())", [ids.form, { nome: "Com ID", fone: "(11) 95555-0099" }, { utm_id: "8002", utm_campaign: "Clareamento (rascunho)" }]);
    await db.query("select process_crm_intake()");
    expect((await one<{ utm_id: string }>("select s.utm_id from crm_lead_sources s join crm_leads l on l.id = s.lead_id where l.name = 'Com ID'")).utm_id).toBe("8002");
  });

  it("conta leads, funil, visitas e motivos por campanha", async () => {
    const gestor = await login("gestor@nass.test");
    const { data, error } = await gestor.rpc("campaign_funnel", funnelArgs(ids.sorriso));
    expect(error).toBeNull();
    const f = data as unknown as Funnel;
    expect(f.leads.find((g) => g.utm_id === "8003")).toMatchObject({ leads: 60, qualified: 12, pending: 6, discarded: 42, scheduled: 5, done: 3, no_show: 2, won: 1, won_value_cents: 350000, scheduled_unqualified: 0 });
    expect(f.visits.find((g) => g.utm_id === "8003")).toMatchObject({ views: 240, starts: 150, completes: 60 });
    expect(f.reasons.filter((r) => r.utm_id === "8003").reduce((t, r) => t + r.total, 0)).toBe(42);
    // Leads sem formulário entram pela campanha do cadastro, sem ID.
    expect(f.leads.find((g) => g.utm_campaign === "clareamento")).toMatchObject({ utm_id: null, leads: 1 });
    expect(JSON.stringify(f)).not.toContain("Contato");
  });

  it("campanha corrigida no cadastro vale mais que a do link", async () => {
    await db.query("update crm_leads set campaign = 'Corrigida' where name = 'Com ID'");
    const owner = await login(USERS.owner.email);
    const f = (await owner.rpc("campaign_funnel", funnelArgs(ids.sorriso))).data as unknown as Funnel;
    expect(f.leads.find((g) => g.utm_campaign === "Corrigida")).toMatchObject({ utm_id: null, leads: 1 });
  });

  it("respeita o dia no fuso da conta", async () => {
    const owner = await login(USERS.owner.email);
    // 23h30 de 1º/06 em São Paulo já é 2/06 em UTC.
    await db.query("insert into crm_leads (client_id, name, campaign, created_at) values ($1, 'Virada', 'fuso', '2026-06-02T02:30:00Z')", [ids.sorriso]);
    const leadsOn = async (d: string) => ((await owner.rpc("campaign_funnel", { p_client: ids.sorriso, p_since: d, p_until: d, p_tz: TZ })).data as unknown as Funnel).leads.length;
    expect([await leadsOn("2026-06-01"), await leadsOn("2026-06-02")]).toEqual([1, 0]);
  });
});

describe("análise gravada", () => {
  it("cruza as três fontes e reconhece que o CPL engana", async () => {
    const owner = await login(USERS.owner.email);
    const session = sessionOf(owner, ids.sorriso);
    const [account] = await listClientAdAccounts(session);
    const saved = (await getAnalysis(session, await runAnalysis(session, account, { period: "30d" })))!;
    const cheap = saved.result.campaigns.find((c) => c.id === "8003")!;
    const good = saved.result.campaigns.find((c) => c.id === "8001")!;
    expect(cheap.metrics).toMatchObject({ spend: 900, leads: 60, cpl: 15, costPerQualified: 75, formRate: 0.25 });
    expect(cheap.problems.map((p) => p.id)).toEqual(expect.arrayContaining(["cpl_misleading", "quality"]));
    expect(good.metrics.cpl!).toBeGreaterThan(cheap.metrics.cpl!);
    expect(good.metrics.costPerQualified!).toBeLessThan(cheap.metrics.costPerQualified!);
    expect(saved).toMatchObject({ author: USERS.owner.name, account_name: "Clínica Sorriso | Anúncios" });
    expect(saved.result.unmatched.map((u) => u.label)).toContain("implante-dez");

    await runAnalysis(session, account, { period: "7d" });
    expect(await listAnalyses(session)).toHaveLength(2);
  });

  it("cliente e atendimento não veem nem rodam; gestor não alcança outro cliente", async () => {
    for (const email of [USERS.viewer.email, USERS.sdr.email]) {
      const who = await login(email);
      expect((await who.from("campaign_analyses").select("id")).data, email).toEqual([]);
      expect((await who.rpc("campaign_funnel", funnelArgs(ids.sorriso))).error?.code, email).toBe("42501");
    }
    const gestor = await login("gestor@nass.test");
    expect((await gestor.from("campaign_analyses").select("id")).data).toHaveLength(2);
    expect((await gestor.rpc("campaign_funnel", funnelArgs(ids.vida))).error?.code).toBe("42501");
    const anonymous = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false } });
    expect((await anonymous.rpc("campaign_funnel", funnelArgs(ids.sorriso))).error?.code).toBe("42501");
  });

  it("ninguém forja, altera ou apaga uma análise", async () => {
    const owner = await login(USERS.owner.email);
    const row = { client_id: ids.sorriso, account_name: "x", since: day(0), until: day(0), payload: {} };
    expect((await owner.from("campaign_analyses").insert(row)).error?.code).toBe("42501");
    const admin = createClient<Database>(url, LOCAL_KEYS.secret, { auth: { persistSession: false } });
    for (const who of [owner, admin]) {
      expect((await who.from("campaign_analyses").update({ account_name: "y" }).eq("client_id", ids.sorriso)).error?.code).toBe("42501");
      expect((await who.from("campaign_analyses").delete().eq("client_id", ids.sorriso)).error?.code).toBe("42501");
    }
  });
});

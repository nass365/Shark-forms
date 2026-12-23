import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalDb, runAs } from "../../scripts/local-supabase/db.mjs";
import { createMetaServer, LOCAL_META, META_ACCOUNTS } from "../../scripts/local-supabase/meta.mjs";
import { LOCAL_PASSWORD, seed, USERS } from "../../scripts/local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "../../scripts/local-supabase/server.mjs";
import type { ClientSession } from "@/lib/auth";
import { getMetaConfig } from "@/modules/ads/config";
import { getAdsView, listClientAdAccounts, loadCredentials } from "@/modules/ads/data";
import { graphList } from "@/modules/ads/graph";
import { authorizationUrl, completeAuthorization, createState, listAdAccounts, revokeAuthorization } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import type { Database, Json } from "@/types/database";

/** Do login à tela, contra a Meta simulada e o Postgres com RLS. Nenhuma conta real. */
let db: PGlite;
let ids: Awaited<ReturnType<typeof seed>>;
let url: string;
const meta = createMetaServer();
const servers: Server[] = [];
const NOW = new Date();

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
async function login(user: { email: string }) {
  const supabase = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.auth.signInWithPassword({ email: user.email, password: LOCAL_PASSWORD });
  if (error) throw error;
  return supabase;
}
const sessionOf = (supabase: Awaited<ReturnType<typeof login>>, clientId: string) => ({ supabase, client: { clientId } }) as unknown as ClientSession;
const config = () => getMetaConfig(process.env, "http://localhost:3100")!;

async function authorize() {
  const page = await (await fetch(authorizationUrl(config(), createState("x").state))).text();
  const back = new URL(/href="([^"]+)">Continuar/.exec(page)![1].replaceAll("&amp;", "&"));
  return completeAuthorization(config(), back.searchParams.get("code")!);
}
async function connect() {
  const owner = await login(USERS.owner);
  const auth = await authorize();
  const saved = await owner.rpc("save_meta_connection", {
    p_meta_user_id: auth.metaUserId, p_name: auth.name, p_expires_at: auth.expiresAt,
    p_ciphertext: sealToken(auth.token, config().tokenKey, auth.metaUserId), p_accounts: auth.accounts as unknown as Json,
  });
  expect(saved.error).toBeNull();
  return { owner, auth };
}
const accountOf = async (metaId: string) => (await db.query<{ id: string; connection_id: string; client_id: string | null; available: boolean }>("select * from ad_accounts where meta_account_id = $1", [metaId])).rows[0];
/** A tela consulta em paralelo: ao falhar a primeira, as outras ainda podem estar a caminho. */
const requestsSettled = async () => {
  for (let last = -1; last !== meta.state.requests.length; ) {
    last = meta.state.requests.length;
    await new Promise((r) => setTimeout(r, 300));
  }
};
const clearCache = () => db.query("delete from meta_cache");

beforeAll(async () => {
  db = await createLocalDb();
  const passwords = new Map<string, string>();
  ids = await seed(db, passwords);
  url = await listen(createSupabaseServer(db, { passwords }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", LOCAL_KEYS.publishable);
  vi.stubEnv("SUPABASE_SECRET_KEY", LOCAL_KEYS.secret);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3100");
  vi.stubEnv("META_APP_ID", LOCAL_META.appId);
  vi.stubEnv("META_APP_SECRET", LOCAL_META.appSecret);
  vi.stubEnv("META_TOKEN_ENCRYPTION_KEY", LOCAL_META.tokenKey);
  vi.stubEnv("META_LOCAL_SIMULATOR_URL", await listen(meta.server));
  vi.spyOn(console, "error").mockImplementation(() => {});

  const { owner } = await connect();
  for (const [metaId, client] of [[META_ACCOUNTS.sorriso, ids.sorriso], [META_ACCOUNTS.vida, ids.vida]]) {
    const { count } = await owner.from("ad_accounts").update({ client_id: client }, { count: "exact" }).eq("meta_account_id", metaId);
    expect(count).toBe(1);
  }
}, 60_000);
beforeEach(async () => {
  Object.assign(meta.state, { permissions: ["ads_read"], accounts: Object.values(META_ACCOUNTS), failWith: null, pageSize: 200, expiresIn: 5183944 });
  await clearCache();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

describe("conexão", () => {
  it("guarda o token cifrado, com validade de 60 dias, e audita quem conectou", async () => {
    const { rows: [c] } = await db.query<{ expires_at: Date }>("select expires_at from meta_connections");
    expect((c.expires_at.getTime() - NOW.getTime()) / 86_400_000).toBeCloseTo(60, 0);
    const { rows: [t] } = await db.query<{ ciphertext: string }>("select ciphertext from meta_connection_tokens");
    expect(t.ciphertext).toMatch(/^v1\./);
    const { rows } = await db.query<{ action: string; actor_id: string; text: string }>("select action, actor_id, a::text as text from audit_log a where entity in ('meta_connections', 'ad_accounts')");
    expect(rows.map((r) => r.action)).toEqual(["connect", "update", "update"]);
    expect(rows.every((r) => r.actor_id === USERS.owner.id && !r.text.includes("v1."))).toBe(true);
  });

  it("recusa sem permissão de leitura, com permissão de escrita ou sem contas", async () => {
    meta.state.permissions = [];
    await expect(authorize()).rejects.toMatchObject({ kind: "missing_permission" });
    meta.state.permissions = ["ads_read", "ads_management"];
    await expect(authorize()).rejects.toMatchObject({ kind: "write_permission" });
    meta.state.permissions = ["ads_read"];
    meta.state.accounts = [];
    await expect(authorize()).rejects.toMatchObject({ kind: "no_accounts" });
  });

  it("reconectar mantém os clientes e marca contas que sumiram", async () => {
    meta.state.accounts = [META_ACCOUNTS.sorriso, META_ACCOUNTS.vida];
    await connect();
    expect((await accountOf(META_ACCOUNTS.sorriso)).client_id).toBe(ids.sorriso);
    expect((await accountOf(META_ACCOUNTS.extra)).available).toBe(false);
    meta.state.accounts = Object.values(META_ACCOUNTS);
    const owner = await login(USERS.owner);
    const { connection_id } = await accountOf(META_ACCOUNTS.sorriso);
    const accounts = await listAdAccounts(await loadCredentials(connection_id));
    expect((await owner.rpc("sync_ad_accounts", { p_connection: connection_id, p_accounts: accounts as unknown as Json })).data).toBe(3);
  });
});

describe("isolamento", () => {
  it("cada cliente vê só a própria conta; atendimento não vê nenhuma", async () => {
    const viewer = await login(USERS.viewer);
    expect((await viewer.from("ad_accounts").select("meta_account_id")).data).toEqual([{ meta_account_id: META_ACCOUNTS.sorriso }]);
    expect(await listClientAdAccounts(sessionOf(viewer, ids.vida))).toEqual([]);
    expect((await viewer.from("meta_connections").select("id")).data).toEqual([]);
    expect((await (await login(USERS.sdr)).from("ad_accounts").select("id")).data).toEqual([]);
  });

  it("ninguém logado lê token ou cache, nem o dono", async () => {
    const anonymous = createClient<Database>(url, LOCAL_KEYS.publishable, { auth: { persistSession: false } });
    for (const who of [await login(USERS.owner), await login(USERS.viewer), anonymous]) {
      expect((await who.from("meta_connection_tokens").select("connection_id")).error?.code).toBe("42501");
      expect((await who.from("meta_cache").select("key")).error?.code).toBe("42501");
    }
    expect((await anonymous.from("ad_accounts").select("id")).error?.code).toBe("42501");
  });

  it("cliente não conecta, não atribui e não apaga conexões", async () => {
    const viewer = await login(USERS.viewer);
    const { id, connection_id } = await accountOf(META_ACCOUNTS.vida);
    expect((await viewer.from("ad_accounts").update({ client_id: ids.sorriso }, { count: "exact" }).eq("id", id)).count).toBe(0);
    const calls = [
      viewer.rpc("save_meta_connection", { p_meta_user_id: "1", p_name: "x", p_expires_at: null, p_ciphertext: "v1.x", p_accounts: [] }),
      viewer.rpc("sync_ad_accounts", { p_connection: connection_id, p_accounts: [] }),
      viewer.rpc("delete_meta_connection", { p_connection: connection_id }),
      viewer.rpc("forget_meta_user", { p_meta_user_id: "555001" }),
    ];
    for (const call of calls) expect((await call).error?.code).toBe("42501");
    const owner = await login(USERS.owner);
    expect((await owner.from("ad_accounts").update({ name: "x" }).eq("id", id)).error?.code).toBe("42501");
  });

  it("trocar o ID na URL não abre campanha de outro cliente", async () => {
    const [account] = await listClientAdAccounts(sessionOf(await login(USERS.viewer), ids.sorriso));
    // 8101 e 7101 são da Estética Vida, e o mesmo token enxerga as duas contas.
    await expect(getAdsView(account, { period: "30d", campaignId: "8101" })).rejects.toMatchObject({ kind: "invalid" });
    await expect(getAdsView(account, { period: "30d", adsetId: "7101" })).rejects.toMatchObject({ kind: "invalid" });
    expect((await db.query("select 1 from meta_cache")).rows).toHaveLength(0);
  });
});

describe("campanhas e métricas", () => {
  const account = async () => (await listClientAdAccounts(sessionOf(await login(USERS.viewer), ids.sorriso)))[0];

  it("lista campanhas, conjuntos e anúncios com criativos e métricas", async () => {
    const a = await account();
    const top = await getAdsView(a, { period: "30d" });
    expect(top.rows.map((r) => r.name)).toEqual(["Implante dezembro", "Clareamento (rascunho)"]);
    expect(top.rows[0]).toMatchObject({ status: "ACTIVE", budget: { amount: 80, period: "daily" }, metrics: { spend: 1250.5, leads: 35 } });
    expect(top.rows[0].metrics.cpl).toBeCloseTo(35.73, 2);
    expect(top.rows[1].metrics).toMatchObject({ spend: 0, cpl: null });
    expect(top.totals).toMatchObject({ spend: 1250.5, impressions: 88000, leads: 35 });

    const sets = await getAdsView(a, { period: "30d", campaignId: "8001" });
    expect(sets).toMatchObject({ level: "adset", campaign: { name: "Implante dezembro" } });
    // Alcance vem da Meta, não da soma das linhas.
    expect(sets.totals.reach).toBeLessThan(sets.rows.reduce((t, r) => t + r.metrics.reach, 0));

    const ads = await getAdsView(a, { period: "30d", campaignId: "8001", adsetId: "7001" });
    expect(ads).toMatchObject({ level: "ad", campaign: { id: "8001" }, adset: { name: "Mulheres 35+ Zona Sul" } });
    expect(ads.rows[0].creative).toMatchObject({ title: "Volte a sorrir", type: "VIDEO", callToAction: "SIGN_UP" });
    expect(ads.rows[1]).toMatchObject({ status: "DISAPPROVED", metrics: { leads: 0, cpl: null } });
  });

  it("percorre todas as páginas sem seguir o link que traz o token", async () => {
    meta.state.pageSize = 1;
    const { items, truncated } = await graphList(await loadCredentials((await account()).connection_id), `act_${META_ACCOUNTS.sorriso}/campaigns`, { fields: "id" });
    expect([items.length, truncated]).toEqual([2, false]);
  });

  it("usa o cache por 15 minutos e cobre limite ou queda da Meta, mas não acesso retirado", async () => {
    const a = await account();
    await getAdsView(a, { period: "30d" }, NOW);
    const before = meta.state.requests.length;
    expect((await getAdsView(a, { period: "30d" }, new Date(NOW.getTime() + 60_000))).stale).toBeNull();
    expect(meta.state.requests.length).toBe(before);

    // Mais tarde, mas ainda no mesmo dia para a chave não mudar.
    await db.query("update meta_cache set fetched_at = fetched_at - interval '20 minutes'");
    meta.state.failWith = { status: 400, code: 17 };
    expect(await getAdsView(a, { period: "30d" }, NOW)).toMatchObject({ stale: "rate_limit", totals: { leads: 35 } });
    meta.state.failWith = { status: 403, code: 200 };
    await expect(getAdsView(a, { period: "30d" }, NOW)).rejects.toMatchObject({ kind: "permission" });
  });

  it("token recusado marca a conexão como vencida e para de chamar a Meta", async () => {
    const a = await account();
    meta.state.failWith = { status: 400, code: 190 };
    await expect(getAdsView(a, { period: "7d" })).rejects.toMatchObject({ kind: "expired" });
    expect((await db.query<{ status: string }>("select status from meta_connections")).rows[0].status).toBe("expired");
    await requestsSettled();
    const before = meta.state.requests.length;
    await expect(getAdsView(a, { period: "7d" })).rejects.toMatchObject({ kind: "expired" });
    expect(meta.state.requests.length).toBe(before);
    meta.state.failWith = null;
    await connect();
    expect((await getAdsView(a, { period: "7d" })).rows).toHaveLength(2);
  });
});

describe("fim da autorização", () => {
  it("em todo o teste só houve leitura, com o token fora das URLs", () => {
    expect(meta.state.requests.length).toBeGreaterThan(20);
    expect(meta.state.requests.filter((r) => r.method !== "GET")).toEqual([]);
    const reads = meta.state.requests.filter((r) => !r.path.startsWith("oauth/"));
    expect(reads.some((r) => /EAA|access_token|client_secret/.test(r.search))).toBe(false);
  });

  it("desconectar retira a autorização na Meta e apaga token, contas e cache", async () => {
    const { connection_id, id } = await accountOf(META_ACCOUNTS.sorriso);
    const credentials = await loadCredentials(connection_id);
    await revokeAuthorization(credentials);
    await expect(listAdAccounts(credentials)).rejects.toMatchObject({ kind: "expired" });
    await db.query("insert into meta_cache (ad_account_id, key, payload) values ($1, 'k', '{}')", [id]);
    expect((await (await login(USERS.owner)).rpc("delete_meta_connection", { p_connection: connection_id })).error).toBeNull();
    for (const table of ["meta_connections", "meta_connection_tokens", "ad_accounts", "meta_cache"]) expect((await db.query(`select 1 from ${table}`)).rows, table).toHaveLength(0);
  });

  it("pedido de exclusão vindo da Meta apaga a conexão", async () => {
    await connect();
    const forget = () => runAs(db, { role: "service_role" }, async (tx) => (await tx.query<{ ok: boolean }>("select forget_meta_user('555001') ok")).rows[0].ok);
    expect(await forget()).toBe(true);
    expect(await forget()).toBe(false);
  });
});

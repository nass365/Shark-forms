import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_API_VERSION, getMetaConfig, missingMetaEnv } from "@/modules/ads/config";
import { dateRange, parseAdsFilters, todayIn } from "@/modules/ads/filters";
import { classifyError } from "@/modules/ads/graph";
import { buildRows, parseAdAccounts, parseInsights } from "@/modules/ads/model";
import { authorizationUrl, createState, isValidState, readSignedRequest } from "@/modules/ads/oauth";
import { openToken, sealToken } from "@/modules/ads/vault";

const SITE = "https://nass.test";
const ENV = { META_APP_ID: "123", META_APP_SECRET: "segredo", META_TOKEN_ENCRYPTION_KEY: "0f".repeat(32) };

describe("configuração", () => {
  it("lista o que falta, sem revelar valores, e usa a versão atual", () => {
    expect(missingMetaEnv({ META_TOKEN_ENCRYPTION_KEY: "curta" }, null)).toEqual(["META_APP_ID", "META_APP_SECRET", "META_TOKEN_ENCRYPTION_KEY", "NEXT_PUBLIC_SITE_URL"]);
    expect(getMetaConfig({}, SITE)).toBeNull();
    expect(getMetaConfig(ENV, SITE)).toMatchObject({
      graphUrl: `https://graph.facebook.com/${DEFAULT_API_VERSION}`,
      redirectUri: "https://nass.test/api/integrations/meta/callback",
    });
  });
  it("o simulador nunca desvia tokens para fora deste computador", () => {
    for (const url of ["https://evil.test", "http://127.0.0.1.evil.test", "http://evil.test@10.0.0.1"]) {
      expect(() => getMetaConfig({ ...ENV, META_LOCAL_SIMULATOR_URL: url }, SITE)).toThrow();
    }
  });
});

describe("login", () => {
  it("pede só leitura", () => {
    const url = new URL(authorizationUrl(getMetaConfig(ENV, SITE)!, "abc"));
    expect(url.origin).toBe("https://www.facebook.com");
    expect(url.searchParams.get("scope")).toBe("ads_read");
    expect(url.searchParams.get("state")).toBe("abc");
    expect(url.href).not.toContain("segredo");
    const business = new URL(authorizationUrl(getMetaConfig({ ...ENV, META_LOGIN_CONFIG_ID: "77" }, SITE)!, "abc"));
    expect(business.searchParams.get("config_id")).toBe("77");
    expect(business.searchParams.has("scope")).toBe(false);
  });
  it("o state só vale para quem começou o login", () => {
    const { state, cookie } = createState("ana");
    expect(isValidState(cookie, state, "ana")).toBe(true);
    expect(isValidState(cookie, state, "bia")).toBe(false);
    expect(isValidState(cookie, createState("ana").state, "ana")).toBe(false);
    expect(isValidState(undefined, state, "ana")).toBe(false);
    expect(isValidState(cookie, null, "ana")).toBe(false);
  });
  it("aceita pedido de exclusão só com assinatura da Meta", () => {
    const payload = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "555" })).toString("base64url");
    const sign = (secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");
    expect(readSignedRequest(`${sign("segredo")}.${payload}`, "segredo")).toBe("555");
    expect(readSignedRequest(`${sign("outro")}.${payload}`, "segredo")).toBeNull();
    expect(readSignedRequest("lixo", "segredo")).toBeNull();
  });
});

describe("cofre", () => {
  const key = Buffer.alloc(32, 7);
  it("cifra, e recusa outra chave, outro dono ou texto alterado", () => {
    const sealed = sealToken("EAAtoken", key, "555");
    expect(sealed).not.toContain("EAAtoken");
    expect(sealToken("EAAtoken", key, "555")).not.toBe(sealed);
    expect(openToken(sealed, key, "555")).toBe("EAAtoken");
    expect(() => openToken(sealed, Buffer.alloc(32, 8), "555")).toThrow();
    expect(() => openToken(sealed, key, "556")).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("alterado").toString("base64url");
    expect(() => openToken(parts.join("."), key, "555")).toThrow();
  });
});

describe("somente leitura", () => {
  it("em todo o código, só optimizer/write.ts altera anúncios, e só execute.ts o usa", () => {
    const all = readdirSync("src", { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/")).filter((f) => /\.tsx?$/.test(f));
    const using = (text: string) => all.filter((f) => readFileSync(`src/${f}`, "utf8").includes(text));
    expect(using("optimizer/write").concat(using('"./write"'))).toEqual(["modules/optimizer/execute.ts"]);
    expect(using("modules/ads/graph").filter((f) => /method:\s*"(POST|DELETE|PUT|PATCH)"/.test(readFileSync(`src/${f}`, "utf8")))).toEqual(["modules/optimizer/write.ts"]);
  });
  it("nenhum arquivo do módulo de anúncios escreve na Meta, exceto retirar a própria autorização", () => {
    const files = readdirSync("src/modules/ads", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(8);
    const methods = files.flatMap((f) => [...readFileSync(`src/modules/ads/${f}`, "utf8").matchAll(/method:\s*"(\w+)"/g)].map((m) => `${f}:${m[1]}`));
    expect(methods.filter((m) => !m.endsWith(":GET"))).toEqual(["oauth.ts:DELETE"]);
    // A rede só é usada em um lugar.
    expect(files.filter((f) => /\bfetch\(/.test(readFileSync(`src/modules/ads/${f}`, "utf8")))).toEqual(["graph.ts"]);
  });
});

describe("respostas da Meta", () => {
  it("lê as métricas sem contar leads em dobro", () => {
    const [i] = parseInsights([{
      campaign_id: "1", spend: "100.50", impressions: "2000", reach: "1500", cpm: "50.25", ctr: "1.5", cpc: "3.35", frequency: "1.333333",
      actions: [{ action_type: "offsite_conversion.fb_pixel_lead", value: "3" }, { action_type: "lead", value: "4" }, { action_type: "onsite_conversion.lead_grouped", value: "1" }],
    }]);
    expect(i.metrics).toEqual({ spend: 100.5, impressions: 2000, reach: 1500, cpm: 50.25, ctr: 1.5, cpc: 3.35, frequency: 1.333333, leads: 4, cpl: 25.125 });
  });
  it("sem leads ou sem entrega, custo fica vazio em vez de zero ou infinito", () => {
    expect(parseInsights([{ spend: "10" }])[0].metrics).toMatchObject({ leads: 0, cpl: null, cpc: null });
    const [row] = buildRows("campaign", [{ id: "9", name: "Nova" }], [], "BRL");
    expect(row).toMatchObject({ status: "UNKNOWN", budget: null, metrics: { spend: 0, cpl: null } });
  });
  it("orçamento em centavos, exceto nas moedas sem centavos; imagem só https", () => {
    const item = { id: "9", name: "x", daily_budget: "8000", creative: { image_url: "javascript:alert(1)", thumbnail_url: "https://cdn.test/a.jpg" } };
    expect(buildRows("ad", [item], [], "BRL")[0]).toMatchObject({ budget: { amount: 80, period: "daily" }, creative: { imageUrl: "https://cdn.test/a.jpg" } });
    expect(buildRows("ad", [item], [], "JPY")[0].budget?.amount).toBe(8000);
    expect(buildRows("campaign", [{ id: "9", daily_budget: "0", lifetime_budget: "150000" }], [], "BRL")[0].budget).toEqual({ amount: 1500, period: "lifetime" });
  });
  it("um item estranho não derruba a lista", () => {
    const good = { account_id: "1", name: "A", currency: "BRL", timezone_name: "America/Sao_Paulo", account_status: 1 };
    expect(parseAdAccounts([good, { account_id: "x" }, null])).toHaveLength(1);
  });
  it("classifica os erros", () => {
    expect([190, 17, 80004, 613, 200, 10, 2, 100].map((c) => classifyError(c, 400))).toEqual(
      ["expired", "rate_limit", "rate_limit", "rate_limit", "permission", "permission", "unavailable", "invalid"]);
    expect(classifyError(null, 503)).toBe("unavailable");
  });
});

describe("período", () => {
  const today = "2026-12-23";
  it("calcula datas inclusivas", () => {
    expect(dateRange({ period: "7d" }, today)).toEqual({ since: "2026-12-17", until: today });
    expect(dateRange({ period: "yesterday" }, today)).toEqual({ since: "2026-12-22", until: "2026-12-22" });
    expect(dateRange({ period: "month" }, today)).toEqual({ since: "2026-12-01", until: today });
    expect(dateRange({ period: "custom", from: "2026-12-10", to: "2026-12-01" }, today)).toEqual({ since: "2026-12-01", until: "2026-12-10" });
    expect(dateRange({ period: "custom", from: "2010-01-01", to: "2030-01-01" }, today)).toEqual({ since: "2024-01-08", until: today });
  });
  it("usa o dia do fuso da conta e ignora parâmetros inválidos", () => {
    const now = new Date("2026-12-23T01:00:00Z");
    expect(todayIn("America/Sao_Paulo", now)).toBe("2026-12-22");
    expect(todayIn("Asia/Tokyo", now)).toBe("2026-12-23");
    expect(todayIn("Fuso/Errado", now)).toBe("2026-12-22");
    expect(parseAdsFilters({ campaign: "1/../me", adset: "abc", account: "x", period: "zzz", from: "ontem" })).toEqual({ period: "30d" });
  });
});

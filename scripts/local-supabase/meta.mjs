// Imitação mínima da Graph API da Meta, com dados fictícios, para o ambiente
// local e os testes. Escuta em 127.0.0.1 e recusa qualquer escrita em anúncios.
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";

export const LOCAL_META = { appId: "1234567890", appSecret: "segredo-do-app-local", tokenKey: "ab".repeat(32) };
export const META_ACCOUNTS = { sorriso: "9001", vida: "9002", extra: "9003" };

const account = (id, name, currency = "BRL", account_status = 1) => ({ id: `act_${id}`, account_id: id, name, currency, account_status, timezone_name: "America/Sao_Paulo" });
const ad = (id, name, effective_status, creative, stats) => ({ id, name, effective_status, creative: { id: `${id}9`, ...creative }, stats });

/** stats: [investimento, impressões, alcance, cliques, leads] */
const ACCOUNTS = [
  {
    ...account(META_ACCOUNTS.sorriso, "Clínica Sorriso | Anúncios"),
    campaigns: [
      {
        id: "8001", name: "Implante dezembro", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "8000",
        adsets: [
          {
            id: "7001", name: "Mulheres 35+ Zona Sul", effective_status: "ACTIVE", optimization_goal: "OFFSITE_CONVERSIONS", daily_budget: "5000",
            ads: [
              ad("6001", "Vídeo depoimento", "ACTIVE", { title: "Volte a sorrir", body: "Avaliação gratuita este mês.", object_type: "VIDEO", call_to_action_type: "SIGN_UP" }, [900, 60000, 24000, 960, 30]),
              ad("6002", "Imagem antes e depois", "DISAPPROVED", { title: "Implante sem dor", body: "Agende sua avaliação.", object_type: "SHARE", call_to_action_type: "LEARN_MORE" }, [100.5, 8000, 6000, 40, 0]),
            ],
          },
          {
            id: "7002", name: "Público semelhante", effective_status: "PAUSED", optimization_goal: "OFFSITE_CONVERSIONS", daily_budget: "3000",
            ads: [ad("6003", "Carrossel", "ADSET_PAUSED", { title: "Conheça a clínica", object_type: "SHARE", call_to_action_type: "WHATSAPP_MESSAGE" }, [250, 20000, 11000, 210, 5])],
          },
        ],
      },
      { id: "8002", name: "Clareamento (rascunho)", effective_status: "PAUSED", objective: "OUTCOME_TRAFFIC", lifetime_budget: "150000", adsets: [] },
    ],
  },
  {
    ...account(META_ACCOUNTS.vida, "Estética Vida"),
    campaigns: [{ id: "8101", name: "Botox sigiloso", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "4000", adsets: [{ id: "7101", name: "Campinas", effective_status: "ACTIVE", optimization_goal: "REACH", ads: [ad("6101", "Botox", "ACTIVE", { title: "Botox" }, [400, 30000, 15000, 300, 8])] }] }],
  },
  { ...account(META_ACCOUNTS.extra, "Conta sem cliente", "USD", 2), campaigns: [] },
];

/** Barata no CPL, ruim em qualidade: R$ 900 e 60 leads. Só entra com { demo: true }. */
const DEMO_CAMPAIGN = {
  id: "8003", name: "Avaliação grátis (público aberto)", effective_status: "ACTIVE", objective: "OUTCOME_LEADS", daily_budget: "3000",
  adsets: [{ id: "7003", name: "Brasil 18-65", effective_status: "ACTIVE", optimization_goal: "OFFSITE_CONVERSIONS", ads: [ad("6004", "Imagem genérica", "ACTIVE", { title: "Avaliação grátis" }, [900, 90000, 60000, 1500, 60])] }],
};

const sum = (ads) => {
  const [spend, impressions, reach, clicks, leads] = ads.reduce((t, a) => t.map((v, i) => v + a.stats[i]), [0, 0, 0, 0, 0]);
  if (impressions === 0) return null;
  // Pessoas se repetem entre anúncios: o alcance do conjunto é menor que a soma.
  const people = ads.length > 1 ? Math.round(reach * 0.8) : reach;
  const n = (v) => v.toFixed(6);
  return {
    spend: spend.toFixed(2), impressions: String(impressions), reach: String(people), cpm: n((spend / impressions) * 1000), ctr: n((clicks / impressions) * 100),
    ...(clicks ? { cpc: n(spend / clicks) } : {}), frequency: n(impressions / people),
    // Como na Meta: "lead" é o total e os demais tipos já estão dentro dele.
    actions: [{ action_type: "link_click", value: String(clicks) }, ...(leads ? [{ action_type: "lead", value: String(leads) }, { action_type: "offsite_conversion.fb_pixel_lead", value: String(leads) }] : [])],
    date_start: "2026-12-01", date_stop: "2026-12-23",
  };
};
const adsOf = { account: (a) => a.campaigns.flatMap(adsOfCampaign), campaign: adsOfCampaign, adset: (s) => s.ads, ad: (x) => [x] };
function adsOfCampaign(c) {
  return c.adsets.flatMap((s) => s.ads);
}

function find(accounts, id) {
  for (const a of accounts) {
    if (a.id === id) return { kind: "account", node: a, account: a };
    for (const campaign of a.campaigns) {
      if (campaign.id === id) return { kind: "campaign", node: campaign, account: a };
      for (const adset of campaign.adsets) if (adset.id === id) return { kind: "adset", node: adset, account: a, campaign };
    }
  }
  return null;
}
const children = (found, level) => {
  const { kind, node } = found;
  if (kind === "account" && level === "campaign") return node.campaigns;
  if (kind === "campaign" && level === "adset") return node.adsets;
  if (kind === "adset" && level === "ad") return node.ads;
  return [];
};

const omit = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([k]) => !keys.includes(k)));

class GraphError extends Error {
  constructor(status, code, extra = {}) {
    super(`erro ${code}`);
    this.status = status;
    this.body = { error: { message: "mensagem da Meta", type: "OAuthException", code, ...extra } };
  }
}

/**
 * @typedef {{ permissions: string[], accounts: string[], failWith: { status: number, code: number } | null, pageSize: number,
 *   expiresIn: number | null, requests: { method: string, path: string, search: string }[], tokens: Set<string> }} MetaState
 */
/** O estado devolvido permite aos testes simular recusas, limites e token vencido. */
export function createMetaServer({ demo = false } = {}) {
  const accounts = ACCOUNTS.map((a) => (demo && a.account_id === META_ACCOUNTS.sorriso ? { ...a, campaigns: [...a.campaigns, DEMO_CAMPAIGN] } : a));
  /** @type {MetaState} */
  const state = { permissions: ["ads_read"], accounts: Object.values(META_ACCOUNTS), failWith: null, pageSize: 200, expiresIn: 5183944, requests: [], tokens: new Set() };
  const codes = new Map();

  function page(items, params) {
    const start = Number(params.get("after") ?? 0);
    const size = Math.min(Number(params.get("limit") ?? 25), state.pageSize);
    const end = start + size;
    return { data: items.slice(start, end), paging: { cursors: { before: String(start), after: String(end) }, ...(end < items.length ? { next: "https://graph.facebook.com/nao-seguir?access_token=segredo" } : {}) } };
  }

  function dialog(params) {
    const back = new URL(params.get("redirect_uri"));
    if (params.get("client_id") !== LOCAL_META.appId || !["127.0.0.1", "localhost"].includes(back.hostname)) throw new GraphError(400, 191);
    const code = randomBytes(8).toString("hex");
    codes.set(code, back.href);
    const link = (extra) => {
      const url = new URL(back);
      for (const [k, v] of Object.entries({ state: params.get("state"), ...extra })) url.searchParams.set(k, v);
      return url.href.replaceAll("&", "&amp;");
    };
    return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Meta simulada</title><body style="font:16px system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1>Meta simulada</h1><p>Tela de teste, sem conta real. O app pede: <b>${params.get("scope") === "ads_read" ? "ler anúncios (ads_read)" : "configuração de login"}</b>.</p>
<p><a href="${link({ code })}">Continuar</a> &nbsp; <a href="${link({ error: "access_denied", error_reason: "user_denied" })}">Cancelar</a></p></body></html>`;
  }

  function issueToken() {
    const token = `EAA${randomBytes(12).toString("hex")}`;
    state.tokens.add(token);
    return token;
  }

  function exchange(params) {
    if (params.get("client_id") !== LOCAL_META.appId || params.get("client_secret") !== LOCAL_META.appSecret) throw new GraphError(400, 1);
    if (params.get("grant_type") === "fb_exchange_token") {
      if (!state.tokens.delete(params.get("fb_exchange_token"))) throw new GraphError(400, 190);
      return { access_token: issueToken(), token_type: "bearer", expires_in: state.expiresIn };
    }
    const code = params.get("code");
    if (codes.get(code) !== params.get("redirect_uri")) throw new GraphError(400, 100);
    codes.delete(code);
    return { access_token: issueToken(), token_type: "bearer", ...(state.expiresIn ? { expires_in: 5400 } : {}) };
  }

  function graph(req, path, params) {
    const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    if (!state.tokens.has(token)) throw new GraphError(400, 190, { error_subcode: 463 });
    if (params.get("appsecret_proof") !== createHmac("sha256", LOCAL_META.appSecret).update(token).digest("hex")) throw new GraphError(400, 100);
    if (req.method === "DELETE" && path === "me/permissions") {
      state.tokens.delete(token);
      return { success: true };
    }
    if (req.method !== "GET") throw new GraphError(403, 200);
    if (path === "me") return { id: "555001", name: "Gestor de Teste" };
    if (path === "me/permissions") return { data: state.permissions.map((permission) => ({ permission, status: "granted" })) };
    if (state.failWith) throw new GraphError(state.failWith.status, state.failWith.code);
    const visible = accounts.filter((a) => state.accounts.includes(a.account_id));
    if (path === "me/adaccounts") return page(visible.map((a) => omit(a, "campaigns")), params);

    const [id, edge] = path.split("/");
    const found = find(accounts, id);
    if (!found || !visible.includes(found.account)) throw new GraphError(400, 100, { error_subcode: 33 });
    if (!edge) return { id, name: found.node.name, account_id: found.account.account_id, ...(found.campaign ? { campaign: { id: found.campaign.id, name: found.campaign.name } } : {}) };
    if (edge === "insights") {
      const level = params.get("level");
      if (!level) return { data: [sum(adsOf[found.kind](found.node))].filter(Boolean) };
      return page(children(found, level).flatMap((c) => { const s = sum(adsOf[level](c)); return s ? [{ [`${level}_id`]: c.id, ...s }] : []; }), params);
    }
    return page(children(found, edge.slice(0, -1)).map((o) => omit(o, "adsets", "ads", "stats")), params);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    state.requests.push({ method: req.method, path, search: url.search });
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": `${type}; charset=utf-8` });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    try {
      if (path === "dialog/oauth") return send(200, dialog(url.searchParams), "text/html");
      send(200, path === "oauth/access_token" ? exchange(url.searchParams) : graph(req, path, url.searchParams));
    } catch (error) {
      if (error instanceof GraphError) return send(error.status, error.body);
      console.error("[meta simulada]", error);
      send(500, { error: { code: 1 } });
    }
  });
  return { server, state };
}

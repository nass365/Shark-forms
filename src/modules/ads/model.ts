import { z } from "zod";

/** Tradução das respostas da Meta. Sem acesso à rede: usado também nas telas. */

const digits = z.string().regex(/^\d{1,32}$/);
export const isMetaId = (value: unknown): value is string => digits.safeParse(value).success;

/** Descarta itens fora do formato em vez de derrubar a lista inteira. */
function parseItems<T>(schema: z.ZodType<T>, items: unknown[]): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/* ------------------------------------------------------------------ contas */
export type AccountInput = { meta_account_id: string; name: string; currency: string; timezone: string; account_status: number };
const accountSchema = z
  .object({
    account_id: digits,
    name: z.string().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    timezone_name: z.string().min(1).max(64),
    account_status: z.number().int(),
  })
  .transform((a): AccountInput => ({
    meta_account_id: a.account_id,
    name: a.name?.trim() || `Conta ${a.account_id}`,
    currency: a.currency,
    timezone: a.timezone_name,
    account_status: a.account_status,
  }));
export const parseAdAccounts = (items: unknown[]) => parseItems(accountSchema, items);

const ACCOUNT_STATUS: Record<number, string> = {
  1: "Ativa", 2: "Desativada", 3: "Pagamento pendente", 7: "Em análise de risco", 8: "Acerto pendente", 9: "Em período de carência",
  100: "Encerramento pendente", 101: "Encerrada",
};
export const accountStatusLabel = (status: number) => ACCOUNT_STATUS[status] ?? "Situação desconhecida";

/* ---------------------------------------------------------------- métricas */
export type Metrics = {
  spend: number;
  impressions: number;
  reach: number;
  cpm: number | null;
  ctr: number | null;
  cpc: number | null;
  frequency: number | null;
  leads: number;
  cpl: number | null;
};
export const NO_DELIVERY: Metrics = { spend: 0, impressions: 0, reach: 0, cpm: null, ctr: null, cpc: null, frequency: null, leads: 0, cpl: null };

export const INSIGHT_FIELDS = "spend,impressions,reach,cpm,ctr,cpc,frequency,actions";
/** Segundo a Meta: todos os leads fora do Facebook mais todos os leads no Facebook. */
const LEAD_ACTION = "lead";

const amount = z.coerce.number().finite().nonnegative();
const insightSchema = z
  .object({
    campaign_id: digits.optional(),
    adset_id: digits.optional(),
    ad_id: digits.optional(),
    spend: amount.default(0),
    impressions: amount.default(0),
    reach: amount.default(0),
    cpm: amount.optional(),
    ctr: amount.optional(),
    cpc: amount.optional(),
    frequency: amount.optional(),
    actions: z.array(z.object({ action_type: z.string(), value: amount.default(0) })).default([]),
  })
  .transform((i) => {
    // Os outros tipos (pixel, formulário nativo) já estão dentro de "lead": somá-los contaria em dobro.
    const leads = i.actions.find((a) => a.action_type === LEAD_ACTION)?.value ?? 0;
    const metrics: Metrics = {
      spend: i.spend, impressions: i.impressions, reach: i.reach, cpm: i.cpm ?? null, ctr: i.ctr ?? null, cpc: i.cpc ?? null,
      frequency: i.frequency ?? null, leads, cpl: leads > 0 ? i.spend / leads : null,
    };
    return { campaign_id: i.campaign_id, adset_id: i.adset_id, ad_id: i.ad_id, metrics };
  });
export const parseInsights = (items: unknown[]) => parseItems(insightSchema, items);

/* ----------------------------------------------------------------- objetos */
export type Level = "campaign" | "adset" | "ad";
export type Creative = {
  title: string | null; body: string | null; imageUrl: string | null; type: string | null; callToAction: string | null;
};
export type AdRow = {
  id: string;
  name: string;
  status: string;
  /** Objetivo da campanha ou meta de otimização do conjunto. */
  goal: string | null;
  budget: { amount: number; period: "daily" | "lifetime" } | null;
  creative: Creative | null;
  metrics: Metrics;
};

export const OBJECT_FIELDS: Record<Level, string> = {
  campaign: "id,name,effective_status,objective,daily_budget,lifetime_budget",
  adset: "id,name,effective_status,optimization_goal,daily_budget,lifetime_budget",
  ad: "id,name,effective_status,creative{id,title,body,image_url,thumbnail_url,object_type,call_to_action_type}",
};

/** Só https: a URL vai para um <img>. */
const httpsUrl = z.string().refine((v) => URL.canParse(v) && new URL(v).protocol === "https:").optional().catch(undefined);
const text = z.string().optional().catch(undefined);
const objectSchema = z.object({
  id: digits,
  name: z.string().default("(sem nome)"),
  effective_status: z.string().default("UNKNOWN"),
  objective: text,
  optimization_goal: text,
  daily_budget: amount.optional().catch(undefined),
  lifetime_budget: amount.optional().catch(undefined),
  creative: z
    .object({ title: text, body: text, image_url: httpsUrl, thumbnail_url: httpsUrl, object_type: text, call_to_action_type: text })
    .optional()
    .catch(undefined),
});

/** Moedas em que a Meta informa o orçamento sem centavos. */
export const currencyUnit = (currency: string) => (WHOLE_CURRENCIES.has(currency) ? 1 : 100);
const WHOLE_CURRENCIES = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);

export function buildRows(level: Level, objects: unknown[], insights: ReturnType<typeof parseInsights>, currency: string): AdRow[] {
  const byId = new Map(insights.map((i) => [i[`${level}_id`], i.metrics]));
  const unit = currencyUnit(currency);
  return parseItems(objectSchema, objects)
    .map((o): AdRow => ({
      id: o.id,
      name: o.name,
      status: o.effective_status,
      goal: o.objective ?? o.optimization_goal ?? null,
      budget: o.daily_budget
        ? { amount: o.daily_budget / unit, period: "daily" }
        : o.lifetime_budget
          ? { amount: o.lifetime_budget / unit, period: "lifetime" }
          : null,
      creative: o.creative
        ? {
            title: o.creative.title ?? null, body: o.creative.body ?? null, imageUrl: o.creative.image_url ?? o.creative.thumbnail_url ?? null,
            type: o.creative.object_type ?? null, callToAction: o.creative.call_to_action_type ?? null,
          }
        : null,
      metrics: byId.get(o.id) ?? NO_DELIVERY,
    }))
    .sort((a, b) => b.metrics.spend - a.metrics.spend || a.name.localeCompare(b.name, "pt-BR"));
}

/* ----------------------------------------------------------------- rótulos */
const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Ativo", PAUSED: "Pausado", CAMPAIGN_PAUSED: "Campanha pausada", ADSET_PAUSED: "Conjunto pausado", ARCHIVED: "Arquivado", DELETED: "Excluído",
  IN_PROCESS: "Processando", WITH_ISSUES: "Com problemas", PENDING_REVIEW: "Em análise", DISAPPROVED: "Reprovado", PREAPPROVED: "Pré-aprovado",
  PENDING_BILLING_INFO: "Falta pagamento",
};
export const statusLabel = (status: string) => STATUS_LABELS[status] ?? "Outra situação";

const GOAL_LABELS: Record<string, string> = {
  OUTCOME_LEADS: "Leads", OUTCOME_SALES: "Vendas", OUTCOME_TRAFFIC: "Tráfego", OUTCOME_ENGAGEMENT: "Engajamento", OUTCOME_AWARENESS: "Reconhecimento",
  OUTCOME_APP_PROMOTION: "Promoção de app", LEAD_GENERATION: "Leads", CONVERSIONS: "Conversões", LINK_CLICKS: "Cliques no link", MESSAGES: "Mensagens",
  OFFSITE_CONVERSIONS: "Conversões no site", LANDING_PAGE_VIEWS: "Visitas à página", REACH: "Alcance", IMPRESSIONS: "Impressões",
  QUALITY_LEAD: "Leads qualificados", CONVERSATIONS: "Conversas",
};
/** Metas novas da Meta aparecem com o nome original, sem travar a tela. */
export const goalLabel = (goal: string) => GOAL_LABELS[goal] ?? goal.replace(/^OUTCOME_/, "").replaceAll("_", " ").toLowerCase();

export function moneyFormatter(currency: string): (value: number | null) => string {
  const format = new Intl.NumberFormat("pt-BR", { style: "currency", currency });
  return (value) => (value === null ? "—" : format.format(value));
}
export const formatDecimal = (value: number | null, suffix = "") =>
  value === null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}`;

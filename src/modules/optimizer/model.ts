import type { Database, OptimizerMode, OptimizerStatus } from "@/types/database";

export type Settings = Pick<
  Database["public"]["Tables"]["optimizer_settings"]["Row"],
  "mode" | "max_change_pct" | "max_actions_per_day" | "cooldown_hours" | "max_account_daily" | "min_leads" | "min_impressions" | "min_days" | "autonomy_actions"
>;
/** Iguais aos do banco. Começa com aprovação humana. */
export const DEFAULT_SETTINGS: Settings = {
  mode: "approval", max_change_pct: 20, max_actions_per_day: 3, cooldown_hours: 72, max_account_daily: null, min_leads: 20, min_impressions: 2000, min_days: 14, autonomy_actions: [],
};
export type CampaignRule = Pick<Database["public"]["Tables"]["optimizer_campaign_rules"]["Row"], "campaign_id" | "blocked" | "autonomy" | "min_daily" | "max_daily">;

export type ExecutableKind = "pause_ad" | "pause_adset" | "decrease_budget" | "increase_budget";
export type Kind = ExecutableKind | "review_budget" | "new_creative" | "lead_quality" | "ab_test" | "improve";
export const AUTONOMOUS_KINDS: ExecutableKind[] = ["pause_ad", "pause_adset", "decrease_budget"];

/** O único formato de mudança que existe: pausar/reativar ou trocar o orçamento diário. */
export type Change = { status: "ACTIVE" | "PAUSED" } | { daily_budget: number };
export const sameChange = (a: Change, b: Change) => ("status" in a ? "status" in b && a.status === b.status : "daily_budget" in b && a.daily_budget === b.daily_budget);

export type Details = {
  reason: string; evidence?: { label: string; value: string }[]; impact?: string; confidence?: "high" | "medium"; items?: string[]; group?: string;
};
export type Proposal = {
  kind: Kind; level: "campaign" | "adset" | "ad"; object_id: string; object_name: string; campaign_id: string; campaign_name: string; currency: string;
  before: Change | null; after: Change | null; details: Details;
};

export const KIND_LABELS: Record<string, string> = {
  pause_ad: "Pausar anúncio", pause_adset: "Pausar conjunto", decrease_budget: "Reduzir orçamento", increase_budget: "Aumentar orçamento", undo: "Desfazer",
  review_budget: "Rever orçamento", new_creative: "Criar novo criativo", lead_quality: "Melhorar qualidade dos leads", ab_test: "Fazer teste A/B", improve: "Oportunidade de melhoria",
};
export const MODES: { value: OptimizerMode; label: string; hint: string }[] = [
  { value: "observe", label: "Observação", hint: "Só analisa e recomenda. Nada pode ser executado." },
  { value: "approval", label: "Aprovação", hint: "Propõe, e só executa o que uma pessoa aprovar." },
  { value: "autonomy", label: "Autonomia limitada", hint: "Executa sozinho só as ações autorizadas, nas campanhas autorizadas. O resto continua esperando aprovação." },
];
export const STATUS_LABELS: Record<OptimizerStatus, string> = {
  proposed: "Aguardando decisão", rejected: "Recusada", accepted: "Aceita", expired: "Vencida", executing: "Executando", executed: "Executada",
  failed: "Não executada", uncertain: "Sem confirmação", undone: "Desfeita",
};

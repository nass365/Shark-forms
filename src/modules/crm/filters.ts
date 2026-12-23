import { z } from "zod";
import { parseResponseFilters, type PeriodKey } from "@/lib/responses/filters";
import type { LeadSource, StageKind } from "@/types/database";
import { SOURCE_LABELS } from "./model";

type RawParams = Record<string, string | string[] | undefined>;

export type LeadFilters = {
  q?: string;
  stageId?: string;
  kind?: StageKind;
  /** "none" = sem responsável. */
  ownerId?: string;
  source?: LeadSource;
  campaign?: string;
  formId?: string;
  period: PeriodKey;
  from?: string;
  to?: string;
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const uuid = (v: string | undefined) => (v && z.uuid().safeParse(v).success ? v : undefined);

/** Filtros da URL, iguais no funil, na lista, na exportação e nos relatórios. */
export function parseLeadFilters(params: RawParams, today?: string): LeadFilters {
  const owner = one(params.owner);
  const source = one(params.source);
  const kind = one(params.kind);
  const { period, from, to } = parseResponseFilters({ period: params.period, from: params.from, to: params.to }, today);
  return {
    q: one(params.q)?.slice(0, 80),
    stageId: uuid(one(params.stage)),
    kind: kind === "open" || kind === "won" || kind === "lost" ? kind : undefined,
    ownerId: owner === "none" ? "none" : uuid(owner),
    source: source && source in SOURCE_LABELS ? (source as LeadSource) : undefined,
    campaign: one(params.campaign)?.slice(0, 200),
    formId: uuid(one(params.form)),
    period,
    from,
    to,
  };
}

export const hasLeadFilters = ({ period, ...rest }: LeadFilters) => period !== "all" || Object.values(rest).some(Boolean);

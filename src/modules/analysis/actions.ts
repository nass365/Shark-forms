"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { assertPermission } from "@/lib/auth";
import { listClientAdAccounts } from "@/modules/ads/data";
import { parseAdsFilters } from "@/modules/ads/filters";
import { MetaError } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { actionError } from "@/modules/core/errors";
import { runAnalysis } from "./data";

const input = z.object({ account: z.uuid(), period: z.string(), from: z.string().optional(), to: z.string().optional() });

/** Só lê a Meta e grava o resultado aqui. Nada muda nas campanhas. */
export async function analyzeCampaigns(clientId: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Dados inválidos" };
  try {
    const session = await assertPermission(clientId, "ads.analyze");
    const account = (await listClientAdAccounts(session)).find((a) => a.id === parsed.data.account);
    if (!account) return { ok: false, error: "Conta de anúncios não encontrada" };
    const id = await runAnalysis(session, account, parseAdsFilters(parsed.data));
    revalidatePath("/c/[slug]/analise", "page");
    return { ok: true, data: { id } };
  } catch (error) {
    if (error instanceof MetaError) return { ok: false, error: META_ERROR_TEXT[error.kind] };
    return actionError(error, "Erro ao analisar as campanhas");
  }
}

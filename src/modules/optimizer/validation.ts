import { z } from "zod";
import { currencyUnit, isMetaId } from "@/modules/ads/model";

const int = (min: number, max: number) => z.coerce.number({ error: "Informe um número" }).int("Use um número inteiro").min(min, `Mínimo: ${min}`).max(max, `Máximo: ${max}`);
/** "1.500,50" ou "1500.50" → menor unidade da moeda. Vazio vira null. */
const money = (currency: string) =>
  z.string().optional().transform((raw, ctx) => {
    const text = raw?.trim();
    if (!text) return null;
    const value = Number(text.includes(",") ? text.replaceAll(".", "").replace(",", ".") : text);
    const minor = Math.round(value * currencyUnit(currency));
    if (Number.isSafeInteger(minor) && minor > 0) return minor;
    ctx.addIssue({ code: "custom", message: "Valor inválido" });
    return z.NEVER;
  });

export const settingsSchema = (currency: string) =>
  z.object({
    mode: z.enum(["observe", "approval", "autonomy"]),
    max_change_pct: int(1, 30), max_actions_per_day: int(1, 20), cooldown_hours: int(24, 720), max_account_daily: money(currency),
    min_leads: int(10, 1000), min_impressions: int(1000, 1_000_000), min_days: z.coerce.number().pipe(z.union([z.literal(14), z.literal(21), z.literal(28)])),
    autonomy_actions: z.array(z.enum(["pause_ad", "pause_adset", "decrease_budget"])).default([]),
  });
export const ruleSchema = (currency: string) =>
  z
    .object({ campaign_id: z.string().refine(isMetaId, "Campanha inválida"), blocked: z.boolean(), autonomy: z.boolean(), min_daily: money(currency), max_daily: money(currency) })
    .refine((r) => r.min_daily === null || r.max_daily === null || r.max_daily >= r.min_daily, { path: ["max_daily"], message: "O máximo precisa ser maior que o mínimo" });

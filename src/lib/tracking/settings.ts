import { z } from "zod";
import type { Block, FormSchema } from "@/lib/form-schema/schema";

/**
 * Configuração de rastreamento (Meta Pixel + Conversions API) de um formulário.
 *
 * Guardada em forms.meta_pixel_id (ID) e forms.tracking_settings (o resto).
 * Vale imediatamente após salvar: não faz parte da versão publicada.
 */

export const PIXEL_ID_PATTERN = /^[0-9]{5,20}$/;

export const META_EVENTS = ["PageView", "ViewContent", "Lead", "Contact"] as const;
export type MetaEventName = (typeof META_EVENTS)[number];

export const trackingEventsSchema = z.object({
  pageView: z.boolean().default(true),
  viewContent: z.boolean().default(true),
  lead: z.boolean().default(true),
  contact: z.boolean().default(false),
});

export const trackingSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  /** Pede consentimento antes de carregar o Pixel (recomendado pela LGPD). */
  requireConsent: z.boolean().default(true),
  events: trackingEventsSchema.default({ pageView: true, viewContent: true, lead: true, contact: false }),
  /** Perguntas que indicam pedido de contato (Contact dispara ao concluir se alguma for respondida). */
  contactBlockIds: z.array(z.string().min(1).max(64)).max(20).default([]),
  /** Espelha Lead/Contact (e PageView/ViewContent) pelo servidor quando há token configurado. */
  conversionsApi: z.boolean().default(false),
});
export type TrackingSettings = z.infer<typeof trackingSettingsSchema>;

/** Configuração completa usada no editor (ID do Pixel + ajustes). */
export const trackingConfigSchema = trackingSettingsSchema.extend({
  pixelId: z.string().regex(PIXEL_ID_PATTERN, "O ID do Pixel tem apenas números (5 a 20 dígitos)").nullable().default(null),
});
export type TrackingConfig = z.infer<typeof trackingConfigSchema>;

export function defaultTrackingSettings(): TrackingSettings {
  return trackingSettingsSchema.parse({});
}

export function parseTrackingSettings(value: unknown): TrackingSettings {
  const result = trackingSettingsSchema.safeParse(value ?? {});
  return result.success ? result.data : defaultTrackingSettings();
}

export function toTrackingConfig(pixelId: string | null | undefined, settings: unknown): TrackingConfig {
  return {
    ...parseTrackingSettings(settings),
    pixelId: pixelId && PIXEL_ID_PATTERN.test(pixelId) ? pixelId : null,
  };
}

export function splitTrackingConfig(config: TrackingConfig): { pixelId: string | null; settings: TrackingSettings } {
  const { pixelId, ...settings } = config;
  return { pixelId, settings };
}

/** O Pixel só roda com rastreamento ativo e um ID válido. */
export function isPixelActive(pixelId: string | null | undefined, settings: TrackingSettings): pixelId is string {
  return settings.enabled && !!pixelId && PIXEL_ID_PATTERN.test(pixelId);
}

/** Tipos de pergunta que fazem sentido como "pedido de contato". */
export function isContactCandidate(block: Block): boolean {
  return ["email", "phone", "name", "yes_no", "short_text", "multiple_choice", "checkboxes", "dropdown"].includes(block.type);
}

/**
 * Houve pedido de contato? Verdadeiro se alguma pergunta marcada foi
 * respondida (em Sim/Não, apenas "Sim"). Usa as respostas apenas localmente:
 * nada do conteúdo vai para o Meta.
 */
export function isContactRequested(settings: TrackingSettings, schema: FormSchema, answers: Record<string, unknown>): boolean {
  if (settings.contactBlockIds.length === 0) return false;
  const blocks = new Map(schema.blocks.map((b) => [b.id, b]));
  return settings.contactBlockIds.some((id) => {
    const block = blocks.get(id);
    if (!block) return false;
    const value = answers[id];
    if (block.type === "yes_no") return value === true;
    if (value === undefined || value === null) return false;
    if (typeof value === "string") return value.trim() !== "";
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });
}

/** IDs de evento determinísticos: os mesmos no navegador e no servidor (deduplicação). */
export const eventIds = {
  pageView: (pageLoadId: string) => `pv.${pageLoadId}`,
  viewContent: (sessionId: string) => `vc.${sessionId}`,
  lead: (responseId: string) => `lead.${responseId}`,
  contact: (responseId: string) => `contact.${responseId}`,
};

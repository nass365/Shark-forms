import { z } from "zod";

/** Payloads aceitos pelos endpoints públicos (/api/public/...). */
export const sessionIdSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "session_id inválido");

/** Token anti-spam emitido pela página pública ("<timestamp>.<assinatura>"). */
export const formTokenSchema = z.string().max(200);

/** "complete" não é aceito do navegador: só o servidor registra conclusões. */
export const eventPayloadSchema = z.object({
  sessionId: sessionIdSchema,
  type: z.enum(["view", "start"]),
  /** Campanha da visita: permite medir a conversão do formulário por campanha. */
  utm: z.object({ id: z.string().max(200).optional(), campaign: z.string().max(200).optional() }).optional(),
  token: z.string().max(200).optional(),
});

/** Cookies do Pixel (_fbp/_fbc), no formato "fb.<n>.<timestamp>.<valor>". */
const fbCookie = z.string().max(500).regex(/^fb\.\d\.\d+\.[\w.-]+$/);

/** Presente apenas quando o visitante autorizou o rastreamento. */
export const trackingPayloadSchema = z.object({
  consent: z.literal(true),
  fbp: fbCookie.optional(),
  fbc: fbCookie.optional(),
});

export const metaEventPayloadSchema = z.object({
  sessionId: sessionIdSchema,
  token: z.string().max(200).optional(),
  eventName: z.enum(["PageView", "ViewContent"]),
  eventId: z.string().max(100).regex(/^(pv|vc)\.[A-Za-z0-9_-]{8,64}$/),
  tracking: trackingPayloadSchema,
});

export const responsePayloadSchema = z.object({
  sessionId: sessionIdSchema,
  status: z.enum(["in_progress", "completed"]),
  answers: z.record(z.string(), z.unknown()),
  token: formTokenSchema.optional(),
  /** Campo invisível (honeypot): pessoas não o preenchem, robôs sim. */
  website: z.string().max(500).optional(),
  tracking: trackingPayloadSchema.optional(),
  metadata: z
    .object({
      utm_source: z.string().max(200).optional(),
      utm_medium: z.string().max(200).optional(),
      utm_campaign: z.string().max(200).optional(),
      utm_content: z.string().max(200).optional(),
      utm_term: z.string().max(200).optional(),
      utm_id: z.string().max(200).optional(),
      referrer: z.string().max(2000).optional(),
    })
    .optional(),
});

export type EventPayload = z.infer<typeof eventPayloadSchema>;
export type ResponsePayload = z.infer<typeof responsePayloadSchema>;

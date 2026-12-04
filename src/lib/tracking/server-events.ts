import "server-only";
import { after } from "next/server";
import type { FormSchema } from "@/lib/form-schema/schema";
import { eventIds, isContactRequested, isPixelActive, parseTrackingSettings, type MetaEventName } from "./settings";
import { logCapiResult, sendCapiEvents, type ServerEvent } from "./capi";

/**
 * Regras de quando o SERVIDOR envia eventos à Conversions API.
 * Só envia com: rastreamento ativo, Conversions API ligada, evento habilitado,
 * consentimento do visitante (quando exigido) e token configurado.
 */

type FormTracking = { title: string; meta_pixel_id: string | null; tracking_settings: unknown };
type Visitor = { ip: string | null; userAgent: string | null; fbp?: string; fbc?: string; consent: boolean };

const EVENT_FLAG: Record<MetaEventName, "pageView" | "viewContent" | "lead" | "contact"> = {
  PageView: "pageView",
  ViewContent: "viewContent",
  Lead: "lead",
  Contact: "contact",
};

/** Lista os eventos que o servidor deve enviar ao concluir uma resposta (função pura). */
export function completionServerEvents(
  form: FormTracking,
  schema: FormSchema,
  answers: Record<string, unknown>,
  responseId: string,
  visitor: Visitor,
  sourceUrl: string,
  now = Date.now(),
): { pixelId: string; events: ServerEvent[] } | null {
  const settings = parseTrackingSettings(form.tracking_settings);
  if (!isPixelActive(form.meta_pixel_id, settings) || !settings.conversionsApi) return null;
  if (settings.requireConsent && !visitor.consent) return null;

  const base = {
    eventTime: Math.floor(now / 1000),
    eventSourceUrl: sourceUrl,
    clientIpAddress: visitor.ip,
    clientUserAgent: visitor.userAgent,
    fbp: visitor.fbp,
    fbc: visitor.fbc,
    customData: { content_name: form.title.slice(0, 100), content_category: "form" },
  };
  const events: ServerEvent[] = [];
  if (settings.events.lead) events.push({ ...base, eventName: "Lead", eventId: eventIds.lead(responseId) });
  if (settings.events.contact && isContactRequested(settings, schema, answers)) {
    events.push({ ...base, eventName: "Contact", eventId: eventIds.contact(responseId) });
  }
  return events.length > 0 ? { pixelId: form.meta_pixel_id!, events } : null;
}

/** PageView/ViewContent espelhados do navegador (mesmo event_id). */
export function browserMirrorEvent(
  form: FormTracking,
  eventName: "PageView" | "ViewContent",
  eventId: string,
  visitor: Visitor,
  sourceUrl: string,
  now = Date.now(),
): { pixelId: string; events: ServerEvent[] } | null {
  const settings = parseTrackingSettings(form.tracking_settings);
  if (!isPixelActive(form.meta_pixel_id, settings) || !settings.conversionsApi) return null;
  if (!settings.events[EVENT_FLAG[eventName]]) return null;
  if (settings.requireConsent && !visitor.consent) return null;
  return {
    pixelId: form.meta_pixel_id!,
    events: [
      {
        eventName,
        eventId,
        eventTime: Math.floor(now / 1000),
        eventSourceUrl: sourceUrl,
        clientIpAddress: visitor.ip,
        clientUserAgent: visitor.userAgent,
        fbp: visitor.fbp,
        fbc: visitor.fbc,
        ...(eventName === "ViewContent" ? { customData: { content_name: form.title.slice(0, 100), content_category: "form" } } : {}),
      },
    ],
  };
}

/** Envia depois de responder ao visitante (não atrasa o formulário). */
export function dispatchAfterResponse(batch: { pixelId: string; events: ServerEvent[] } | null, context: string) {
  if (!batch) return;
  after(async () => {
    logCapiResult(context, await sendCapiEvents(batch.pixelId, batch.events));
  });
}

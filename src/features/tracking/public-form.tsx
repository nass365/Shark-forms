"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DesignSettings, FormSchema } from "@/lib/form-schema/schema";
import { eventIds, isContactRequested, isPixelActive, type TrackingSettings } from "@/lib/tracking/settings";
import { FormRenderer } from "@/features/renderer/form-renderer";
import { getSessionId, sendServerMetaEvent, setTrackingFields } from "@/features/renderer/live-client";
import { initMetaPixel, metaBrowserIds, setMetaConsent, trackMetaEvent } from "./meta-pixel";
import { setConsent, useConsent } from "./consent";
import { ConsentBanner } from "./consent-banner";

type Completed = { responseId: string; contact: boolean };

/** Marca "já disparado" por sessão do navegador: recarregar a página não repete o evento. */
function once(key: string): boolean {
  try {
    const storageKey = `meta_evt_${key}`;
    if (sessionStorage.getItem(storageKey)) return false;
    sessionStorage.setItem(storageKey, "1");
    return true;
  } catch {
    return true;
  }
}

/**
 * Página pública com Meta Pixel. Regras:
 * - O Pixel só carrega aqui, com rastreamento ativo, ID válido e consentimento
 *   (quando exigido).
 * - PageView: uma vez por carregamento da página. ViewContent: uma vez por
 *   sessão de preenchimento. Lead/Contact: uma vez por resposta concluída.
 * - Nenhuma resposta vai nos parâmetros: só o nome do formulário.
 */
export function PublicForm({
  schema,
  design,
  slug,
  token,
  formTitle,
  pixelId,
  tracking,
}: {
  schema: FormSchema;
  design: DesignSettings;
  slug: string;
  token: string;
  formTitle: string;
  pixelId: string | null;
  tracking: TrackingSettings;
}) {
  const active = isPixelActive(pixelId, tracking);
  const consent = useConsent();
  const allowed = active && (!tracking.requireConsent || consent === "granted");
  const [displayed, setDisplayed] = useState(false);
  const [completed, setCompleted] = useState<Completed | null>(null);
  const pageViewSentRef = useRef(false);
  const pixelLoadedRef = useRef(false);
  const mirror = tracking.conversionsApi;
  const params = { content_name: formTitle.slice(0, 100), content_category: "form" };

  // Payload das respostas leva o consentimento (para a Conversions API no servidor).
  useEffect(() => {
    setTrackingFields(() => (allowed ? { consent: true as const, ...metaBrowserIds() } : null));
    return () => setTrackingFields(() => null);
  }, [allowed]);

  // Carrega o Pixel + PageView (uma vez por página).
  useEffect(() => {
    if (!allowed || !pixelId) return;
    initMetaPixel(pixelId);
    if (pixelLoadedRef.current) setMetaConsent(true);
    pixelLoadedRef.current = true;
    if (tracking.events.pageView && !pageViewSentRef.current) {
      pageViewSentRef.current = true;
      const eventId = eventIds.pageView(crypto.randomUUID().replace(/-/g, ""));
      trackMetaEvent("PageView", eventId);
      if (mirror) void sendServerMetaEvent(slug, "PageView", eventId);
    }
  }, [allowed, pixelId, tracking.events.pageView, mirror, slug]);

  // Consentimento retirado depois de carregar: o Pixel para de enviar.
  useEffect(() => {
    if (pixelLoadedRef.current && active && tracking.requireConsent && consent === "denied") setMetaConsent(false);
  }, [consent, active, tracking.requireConsent]);

  // ViewContent: o formulário foi exibido (uma vez por sessão).
  useEffect(() => {
    if (!allowed || !displayed || !tracking.events.viewContent) return;
    const sessionId = getSessionId();
    if (!once(`vc_${slug}_${sessionId}`)) return;
    const eventId = eventIds.viewContent(sessionId);
    trackMetaEvent("ViewContent", eventId, params);
    if (mirror) void sendServerMetaEvent(slug, "ViewContent", eventId);
    // params é derivado de formTitle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, displayed, tracking.events.viewContent, slug, mirror, formTitle]);

  // Lead e Contact: somente após a conclusão aceita pelo servidor.
  useEffect(() => {
    if (!allowed || !completed) return;
    if (tracking.events.lead && once(`lead_${completed.responseId}`)) {
      trackMetaEvent("Lead", eventIds.lead(completed.responseId), params);
    }
    if (tracking.events.contact && completed.contact && once(`contact_${completed.responseId}`)) {
      trackMetaEvent("Contact", eventIds.contact(completed.responseId), params);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, completed, tracking.events.lead, tracking.events.contact, formTitle]);

  const onDisplayed = useCallback(() => setDisplayed(true), []);
  const onCompleted = useCallback(
    ({ responseId, answers }: { responseId: string | null; answers: Record<string, unknown> }) => {
      // responseId nulo = envio descartado pelo anti-spam: não conta como Lead.
      if (!responseId) return;
      // O conteúdo das respostas é usado só aqui, para saber se houve pedido de contato.
      setCompleted({ responseId, contact: isContactRequested(tracking, schema, answers) });
    },
    [tracking, schema],
  );

  return (
    <>
      <FormRenderer
        schema={schema}
        design={design}
        mode="live"
        slug={slug}
        token={token}
        onDisplayed={active ? onDisplayed : undefined}
        onCompleted={active ? onCompleted : undefined}
      />
      {active && tracking.requireConsent ? (
        <ConsentBanner state={consent} onDecide={setConsent} />
      ) : null}
    </>
  );
}

"use client";

import { createClient } from "@/lib/supabase/client";
import type { FileAnswer } from "@/lib/form-schema/files";

/**
 * Comunicação da página pública com os endpoints seguros do servidor.
 * Nenhuma chave secreta passa por aqui: o envio de arquivos usa uma URL
 * assinada emitida pelo servidor para um caminho específico.
 */

const SESSION_KEY = "form_session_id";

/** Token anti-spam emitido pelo servidor ao abrir a página pública. */
let formToken: string | undefined;
export function setFormToken(token: string | undefined) {
  formToken = token;
}

/**
 * Rastreamento autorizado pelo visitante. Só com ele o servidor pode enviar
 * eventos à Conversions API; os cookies _fbp/_fbc vão junto para o Meta
 * casar os eventos do servidor com os do Pixel.
 */
let trackingFields: () => { consent: true; fbp?: string; fbc?: string } | null = () => null;
export function setTrackingFields(provider: typeof trackingFields) {
  trackingFields = provider;
}
function trackingPayload() {
  const fields = trackingFields();
  return fields ? { tracking: fields } : {};
}

export function getSessionId(): string {
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID().replace(/-/g, "");
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

export function resetSessionId() {
  sessionStorage.removeItem(SESSION_KEY);
}

async function post<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string; details?: unknown }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; details?: unknown } & T;
    if (!res.ok || json.ok === false) return { ok: false, error: json.error ?? "Falha na comunicação", details: json.details };
    return { ok: true, data: json };
  } catch {
    return { ok: false, error: "Sem conexão. Verifique sua internet e tente novamente." };
  }
}

/** Funil interno (sem cookies de terceiros). "complete" é registrado pelo servidor. */
export function sendEvent(slug: string, type: "view" | "start") {
  const { utm_id: id, utm_campaign: campaign } = utmMetadata();
  return post(`/api/public/forms/${encodeURIComponent(slug)}/events`, { sessionId: getSessionId(), type, token: formToken, ...(id || campaign ? { utm: { id, campaign } } : {}) });
}

function utmMetadata() {
  const params = new URLSearchParams(window.location.search);
  const meta: Record<string, string> = {};
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id"]) {
    const v = params.get(key);
    if (v) meta[key] = v.slice(0, 200);
  }
  if (document.referrer) meta.referrer = document.referrer.slice(0, 2000);
  return meta;
}

export function saveResponse(
  slug: string,
  answers: Record<string, unknown>,
  status: "in_progress" | "completed",
  honeypot?: string,
) {
  return post<{ id: string | null; duplicate?: boolean }>(`/api/public/forms/${encodeURIComponent(slug)}/responses`, {
    sessionId: getSessionId(),
    status,
    answers,
    token: formToken,
    ...(honeypot ? { website: honeypot } : {}),
    ...(status === "completed" ? trackingPayload() : {}),
    metadata: utmMetadata(),
  });
}

/** Espelha um evento do Pixel pela Conversions API (servidor), com o mesmo event_id. */
export function sendServerMetaEvent(slug: string, eventName: "PageView" | "ViewContent", eventId: string) {
  const tracking = trackingFields();
  if (!tracking) return;
  return post(`/api/public/forms/${encodeURIComponent(slug)}/meta`, {
    sessionId: getSessionId(),
    token: formToken,
    eventName,
    eventId,
    tracking,
  });
}

export async function uploadFile(slug: string, blockId: string, file: File): Promise<{ ok: true; file: FileAnswer } | { ok: false; error: string }> {
  const ticket = await post<{ path: string; token: string }>(`/api/public/forms/${encodeURIComponent(slug)}/uploads`, {
    sessionId: getSessionId(),
    blockId,
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type || "application/octet-stream",
    token: formToken,
  });
  if (!ticket.ok) return ticket;
  const supabase = createClient();
  const { error } = await supabase.storage.from("form-uploads").uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
    contentType: file.type || "application/octet-stream",
  });
  if (error) return { ok: false, error: "Falha ao enviar o arquivo" };
  return { ok: true, file: { path: ticket.data.path, name: file.name, size: file.size, type: file.type || "application/octet-stream" } };
}

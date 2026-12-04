import "server-only";
import type { MetaEventName } from "./settings";

/**
 * Meta Conversions API (envio de eventos pelo servidor).
 *
 * - Tokens só existem em variáveis de ambiente privadas (sem NEXT_PUBLIC_) e
 *   este módulo é "server-only": não entra no bundle do navegador.
 *   - META_CAPI_ACCESS_TOKEN: token padrão (vale para qualquer Pixel).
 *   - META_CAPI_ACCESS_TOKEN_<PIXEL_ID>: token específico de um Pixel.
 *   - META_CAPI_TEST_EVENT_CODE (opcional): envia como evento de teste
 *     (aparece em "Testar eventos" no Gerenciador de Eventos).
 *   - META_GRAPH_API_VERSION (opcional): versão da Graph API.
 * - Cada evento leva o mesmo event_id usado pelo Pixel no navegador, para o
 *   Meta deduplicar (mesmo event_name + event_id = um único evento).
 * - user_data usa apenas IP, navegador e os cookies _fbp/_fbc. Nenhuma
 *   resposta do formulário é enviada.
 */

const DEFAULT_GRAPH_VERSION = "v23.0";
const TOKEN_PREFIX = "META_CAPI_ACCESS_TOKEN_";

export type CapiAvailability = { defaultToken: boolean; pixelIds: string[] };

/** O que o painel pode saber: se há token (nunca o token). */
export function capiAvailability(env: NodeJS.ProcessEnv = process.env): CapiAvailability {
  return {
    defaultToken: !!env.META_CAPI_ACCESS_TOKEN,
    pixelIds: Object.keys(env)
      .filter((k) => k.startsWith(TOKEN_PREFIX) && /^[0-9]{5,20}$/.test(k.slice(TOKEN_PREFIX.length)) && env[k])
      .map((k) => k.slice(TOKEN_PREFIX.length)),
  };
}

export function getCapiToken(pixelId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return env[`${TOKEN_PREFIX}${pixelId}`] || env.META_CAPI_ACCESS_TOKEN || null;
}

export type ServerEvent = {
  eventName: MetaEventName;
  eventId: string;
  /** Unix, em segundos. */
  eventTime: number;
  eventSourceUrl: string;
  clientIpAddress: string | null;
  clientUserAgent: string | null;
  fbp?: string;
  fbc?: string;
  /** Somente dados do formulário (nunca respostas). */
  customData?: { content_name?: string; content_category?: string };
};

export function buildCapiPayload(events: ServerEvent[], testEventCode?: string) {
  return {
    data: events.map((e) => ({
      event_name: e.eventName,
      event_time: e.eventTime,
      event_id: e.eventId,
      event_source_url: e.eventSourceUrl,
      action_source: "website",
      user_data: {
        ...(e.clientIpAddress && e.clientIpAddress !== "unknown" ? { client_ip_address: e.clientIpAddress } : {}),
        ...(e.clientUserAgent ? { client_user_agent: e.clientUserAgent } : {}),
        ...(e.fbp ? { fbp: e.fbp } : {}),
        ...(e.fbc ? { fbc: e.fbc } : {}),
      },
      ...(e.customData ? { custom_data: e.customData } : {}),
    })),
    ...(testEventCode ? { test_event_code: testEventCode } : {}),
  };
}

export type CapiResult = { ok: true; received: number } | { ok: false; skipped: true; reason: string } | { ok: false; error: string };

/**
 * Envia eventos ao Meta. Sem token configurado, não faz nada (o Pixel no
 * navegador continua funcionando sozinho).
 */
export async function sendCapiEvents(
  pixelId: string,
  events: ServerEvent[],
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<CapiResult> {
  const env = options.env ?? process.env;
  const token = getCapiToken(pixelId, env);
  if (!token) return { ok: false, skipped: true, reason: "sem token da Conversions API" };
  if (events.length === 0) return { ok: false, skipped: true, reason: "nenhum evento" };

  const version = env.META_GRAPH_API_VERSION || DEFAULT_GRAPH_VERSION;
  const body = { ...buildCapiPayload(events, env.META_CAPI_TEST_EVENT_CODE || undefined), access_token: token };

  try {
    const res = await (options.fetchImpl ?? fetch)(`https://graph.facebook.com/${version}/${encodeURIComponent(pixelId)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json().catch(() => ({}))) as { events_received?: number; error?: { message?: string } };
    if (!res.ok) return { ok: false, error: json.error?.message ?? `HTTP ${res.status}` };
    return { ok: true, received: json.events_received ?? events.length };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "falha de rede" };
  }
}

/** Registra o resultado sem jamais imprimir o token. */
export function logCapiResult(context: string, result: CapiResult) {
  if ("error" in result) console.error(`[capi] ${context}: ${result.error}`);
}

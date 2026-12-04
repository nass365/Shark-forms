"use client";

import type { MetaEventName } from "@/lib/tracking/settings";

/**
 * Carregamento do Meta Pixel (fbevents.js oficial) e disparo de eventos.
 * Usado SOMENTE pela página pública /f/[slug]; o painel nunca importa este módulo.
 */

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

const SCRIPT_SRC = "https://connect.facebook.net/en_US/fbevents.js";
/** Pixels já inicializados, por instância do fbq. */
const initialized = new WeakMap<Fbq, Set<string>>();

/** Instala o fbq (mesmo código do snippet oficial) e carrega o script uma única vez. */
function ensureFbq(): Fbq {
  if (window.fbq) return window.fbq;
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.queue = [];
  window.fbq = fbq;
  if (!window._fbq) window._fbq = fbq;

  const script = document.createElement("script");
  script.async = true;
  script.src = SCRIPT_SRC;
  document.head.appendChild(script);
  return fbq;
}

/** Inicializa o Pixel (idempotente: re-renderizações não reinicializam). */
export function initMetaPixel(pixelId: string) {
  const fbq = ensureFbq();
  const ids = initialized.get(fbq) ?? new Set<string>();
  initialized.set(fbq, ids);
  if (ids.has(pixelId)) return;
  // Desliga a detecção automática de eventos (cliques/formulários) do Meta:
  // somente os eventos configurados aqui são enviados.
  fbq("set", "autoConfig", false, pixelId);
  fbq("init", pixelId);
  ids.add(pixelId);
}

export function trackMetaEvent(name: MetaEventName, eventId: string, params: Record<string, string> = {}) {
  window.fbq?.("track", name, params, { eventID: eventId });
}

/** Ao retirar o consentimento depois de carregado, o Pixel para de enviar. */
export function setMetaConsent(granted: boolean) {
  window.fbq?.("consent", granted ? "grant" : "revoke");
}

function readCookie(name: string): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

/** Cookies do Pixel usados pela Conversions API para casar eventos (não são dados pessoais do formulário). */
export function metaBrowserIds(): { fbp?: string; fbc?: string } {
  const fbp = readCookie("_fbp");
  const fbc = readCookie("_fbc");
  return { ...(fbp ? { fbp } : {}), ...(fbc ? { fbc } : {}) };
}

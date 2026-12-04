"use client";

import { useSyncExternalStore } from "react";

/**
 * Consentimento de cookies de marketing, guardado no navegador do visitante.
 * Vale para todos os formulários deste domínio.
 */

export type ConsentState = "granted" | "denied" | "unknown";

const KEY = "tracking_consent_v1";
const EVENT = "tracking-consent-change";

/** Reserva para navegadores sem localStorage (decisão vale só nesta página). */
let memory: ConsentState = "unknown";

function read(): ConsentState {
  try {
    const value = localStorage.getItem(KEY);
    return value === "granted" || value === "denied" ? value : memory;
  } catch {
    return memory;
  }
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(EVENT, callback);
  };
}

export function setConsent(value: "granted" | "denied") {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // Navegação privada sem storage: vale só para esta página.
    memory = value;
  }
  window.dispatchEvent(new Event(EVENT));
}

/** No servidor e na hidratação é "unknown"; depois reflete o que o visitante escolheu. */
export function useConsent(): ConsentState {
  return useSyncExternalStore(subscribe, read, () => "unknown");
}

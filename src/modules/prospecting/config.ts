import "server-only";
import { getConfiguredSiteUrl } from "@/lib/env";
import { DEFAULT_API_VERSION } from "@/modules/ads/config";

type Env = Record<string, string | undefined>;
const read = (env: Env, name: string) => env[name]?.trim() || null;

/** Simulador do ambiente local. Só aceita este computador. */
export function simulator(env: Env = process.env): string | null {
  const raw = read(env, "PROSPECTING_LOCAL_SIMULATOR_URL");
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("PROSPECTING_LOCAL_SIMULATOR_URL só aceita http://127.0.0.1");
  return url.origin;
}

export const placesConfig = (env: Env = process.env) => {
  const key = read(env, "GOOGLE_PLACES_API_KEY");
  return key ? { key, url: `${simulator(env) ?? "https://places.googleapis.com"}/v1/places:searchText` } : null;
};

export const whatsappConfig = (env: Env = process.env) => {
  const token = read(env, "WHATSAPP_ACCESS_TOKEN");
  const phoneId = read(env, "WHATSAPP_PHONE_NUMBER_ID");
  const appSecret = read(env, "WHATSAPP_APP_SECRET") ?? read(env, "META_APP_SECRET");
  const verifyToken = read(env, "WHATSAPP_VERIFY_TOKEN");
  if (!token || !phoneId || !/^\d+$/.test(phoneId) || !appSecret || !verifyToken) return null;
  // Modelo aprovado pela Meta, com {{1}} = nome da clínica. Cobrado pela Meta: vazio desliga.
  return { token, phoneId, appSecret, verifyToken, template: read(env, "WHATSAPP_TEMPLATE_NAME"), url: `${simulator(env) ?? "https://graph.facebook.com"}/${DEFAULT_API_VERSION}/${phoneId}/messages` };
};

export const emailConfig = (env: Env = process.env) => {
  const key = read(env, "RESEND_API_KEY");
  const from = read(env, "RESEND_FROM");
  const webhookSecret = read(env, "RESEND_WEBHOOK_SECRET");
  // Sem o webhook não daria para receber "não quero mais": o canal fica desligado.
  return key && from && webhookSecret ? { key, from, webhookSecret, url: simulator(env) ?? "https://api.resend.com" } : null;
};

export const siteUrl = () => getConfiguredSiteUrl() ?? "http://localhost:3000";
export const PRIVACY_PATH = "/privacidade/prospeccao";
export const USER_AGENT_NAME = "ClinicProspector";
/** Identifica o robô e leva à página que explica a coleta. */
export const userAgent = () => `Mozilla/5.0 (compatible; ${USER_AGENT_NAME}/1.0; +${siteUrl()}${PRIVACY_PATH})`;

import "server-only";
import { getConfiguredSiteUrl } from "@/lib/env";

/** Versão lançada em 04/11/2026. A Marketing API aposenta versões em cerca de um ano: revisar a cada trimestre. */
export const DEFAULT_API_VERSION = "v27.0";
export const CALLBACK_PATH = "/api/integrations/meta/callback";
/** A única permissão pedida. Não permite criar, editar ou pausar nada. */
export const SCOPE = "ads_read";

export type MetaConfig = {
  appId: string;
  appSecret: string;
  tokenKey: Buffer;
  /** Facebook Login for Business: a configuração substitui o scope. */
  loginConfigId: string | null;
  redirectUri: string;
  graphUrl: string;
  dialogUrl: string;
};

type Env = Record<string, string | undefined>;

/** Simulador do ambiente local. Só aceita este computador: não desvia tokens reais. */
function simulatorOrigin(env: Env): string | null {
  const raw = env.META_LOCAL_SIMULATOR_URL?.trim();
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("META_LOCAL_SIMULATOR_URL só aceita http://127.0.0.1");
  return url.origin;
}

/** Nomes das variáveis que faltam ou estão inválidas (nunca os valores). */
export function missingMetaEnv(env: Env = process.env, siteUrl = getConfiguredSiteUrl()): string[] {
  const missing: string[] = [];
  if (!/^\d+$/.test(env.META_APP_ID?.trim() ?? "")) missing.push("META_APP_ID");
  if (!env.META_APP_SECRET?.trim()) missing.push("META_APP_SECRET");
  if (!/^[0-9a-f]{64}$/i.test(env.META_TOKEN_ENCRYPTION_KEY?.trim() ?? "")) missing.push("META_TOKEN_ENCRYPTION_KEY");
  if (!siteUrl) missing.push("NEXT_PUBLIC_SITE_URL");
  return missing;
}

export function getMetaConfig(env: Env = process.env, siteUrl = getConfiguredSiteUrl()): MetaConfig | null {
  if (missingMetaEnv(env, siteUrl).length > 0) return null;
  const version = env.META_MARKETING_API_VERSION?.trim() || DEFAULT_API_VERSION;
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("META_MARKETING_API_VERSION inválida (exemplo: v27.0)");
  const simulator = simulatorOrigin(env);
  return {
    appId: env.META_APP_ID!.trim(),
    appSecret: env.META_APP_SECRET!.trim(),
    tokenKey: Buffer.from(env.META_TOKEN_ENCRYPTION_KEY!.trim(), "hex"),
    loginConfigId: env.META_LOGIN_CONFIG_ID?.trim() || null,
    redirectUri: `${siteUrl}${CALLBACK_PATH}`,
    graphUrl: `${simulator ?? "https://graph.facebook.com"}/${version}`,
    dialogUrl: `${simulator ?? "https://www.facebook.com"}/${version}/dialog/oauth`,
  };
}

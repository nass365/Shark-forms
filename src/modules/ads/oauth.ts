import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { SCOPE, WRITE_SCOPE, type MetaConfig } from "./config";
import { appSecretProof, graphGet, graphList, requestJson, type Credentials } from "./graph";
import { parseAdAccounts, type AccountInput } from "./model";

/**
 * Login da Meta (código de autorização). A senha é digitada só no site da Meta.
 * O `state` fica num cookie httpOnly preso à pessoa logada: impede que um link
 * forjado conecte a conta de outra pessoa.
 */
export const STATE_COOKIE = "nass_meta_oauth";
export const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/api/integrations/meta",
  maxAge: 600,
} as const;

/** O tipo de acesso pedido vai no state, que o cookie protege: a volta não consegue trocá-lo. */
export function createState(userId: string, write = false): { state: string; cookie: string } {
  const state = `${write ? "w" : "r"}${randomBytes(32).toString("base64url")}`;
  return { state, cookie: `${userId}.${state}` };
}

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

export const isValidState = (cookie: string | undefined, state: string | null, userId: string) =>
  !!cookie && !!state && sameText(cookie, `${userId}.${state}`);

export const isWriteState = (state: string | null) => state?.startsWith("w") ?? false;

export function authorizationUrl(config: MetaConfig, state: string): string {
  const write = isWriteState(state);
  const configId = write ? config.writeLoginConfigId : config.loginConfigId;
  const qs = new URLSearchParams({ client_id: config.appId, redirect_uri: config.redirectUri, state, response_type: "code" });
  if (configId) {
    qs.set("config_id", configId);
    qs.set("override_default_response_type", "true");
  } else {
    qs.set("scope", write ? `${SCOPE},${WRITE_SCOPE}` : SCOPE);
    // Volta a perguntar se a pessoa tinha recusado antes.
    qs.set("auth_type", "rerequest");
  }
  return `${config.dialogUrl}?${qs}`;
}

type TokenResponse = { access_token: string; expires_in?: number };
/** `kind` vira a mensagem da tela. */
export class ConnectError extends Error {
  constructor(readonly kind: "missing_permission" | "missing_write" | "write_permission" | "no_accounts") {
    super(kind);
  }
}

const tokenRequest = (config: MetaConfig, params: Record<string, string>) =>
  requestJson<TokenResponse>(
    `${config.graphUrl}/oauth/access_token?${new URLSearchParams({ client_id: config.appId, client_secret: config.appSecret, ...params })}`,
    { method: "GET" },
  );

export type Authorization = { token: string; expiresAt: string | null; metaUserId: string; name: string; accounts: AccountInput[]; canWrite: boolean };

export async function completeAuthorization(config: MetaConfig, code: string, write = false, now = Date.now()): Promise<Authorization> {
  let grant = await tokenRequest(config, { redirect_uri: config.redirectUri, code });
  // Token de pessoa dura cerca de 2 horas: troca pelo de 60 dias. O de sistema não vence.
  if (grant.expires_in) grant = await tokenRequest(config, { grant_type: "fb_exchange_token", fb_exchange_token: grant.access_token });

  const credentials: Credentials = { ...config, token: grant.access_token };
  const [me, permissions] = await Promise.all([
    graphGet<{ id: string; name?: string }>(credentials, "me", { fields: "id,name" }),
    graphGet<{ data?: { permission: string; status: string }[] }>(credentials, "me/permissions"),
  ]);
  const granted = new Set((permissions.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission));
  // Leitura continua sendo só leitura: edição não entra sem ter sido pedida.
  if (!write && granted.has(WRITE_SCOPE)) throw new ConnectError("write_permission");
  if (write && !granted.has(WRITE_SCOPE)) throw new ConnectError("missing_write");
  if (!granted.has(SCOPE)) throw new ConnectError("missing_permission");

  const accounts = await listAdAccounts(credentials);
  if (accounts.length === 0) throw new ConnectError("no_accounts");
  return {
    token: grant.access_token,
    expiresAt: grant.expires_in ? new Date(now + grant.expires_in * 1000).toISOString() : null,
    metaUserId: me.id,
    name: me.name?.trim() || "Conta da Meta",
    canWrite: write,
    accounts,
  };
}

export async function listAdAccounts(credentials: Credentials): Promise<AccountInput[]> {
  const { items } = await graphList(credentials, "me/adaccounts", { fields: "account_id,name,account_status,currency,timezone_name" });
  return parseAdAccounts(items);
}

/**
 * Remove a autorização do app na Meta. É a única chamada que não é GET, e só
 * alcança a permissão da própria pessoa, nunca campanhas.
 */
export async function revokeAuthorization({ graphUrl, appSecret, token }: Credentials): Promise<void> {
  await requestJson(`${graphUrl}/me/permissions?appsecret_proof=${appSecretProof(token, appSecret)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** Aviso assinado pela Meta (`signed_request`). Devolve o ID da pessoa ou null se a assinatura não confere. */
export function readSignedRequest(signedRequest: string, appSecret: string): string | null {
  const [signature, payload] = signedRequest.split(".");
  if (!signature || !payload) return null;
  const expected = createHmac("sha256", appSecret).update(payload).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { algorithm?: string; user_id?: unknown };
    const id = String(data.user_id ?? "");
    return data.algorithm?.toUpperCase() === "HMAC-SHA256" && /^\d{1,32}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

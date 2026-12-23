import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { checkMember } from "@/lib/auth";
import { getMetaConfig } from "@/modules/ads/config";
import { completeAuthorization, ConnectError, isValidState, isWriteState, STATE_COOKIE, STATE_COOKIE_OPTIONS } from "@/modules/ads/oauth";
import { sealToken } from "@/modules/ads/vault";
import type { Json } from "@/types/database";

/** Volta do login da Meta. Troca o código pelo token, cifra e guarda. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const store = await cookies();
  const cookie = store.get(STATE_COOKIE)?.value;

  const config = getMetaConfig();
  const site = config ? new URL(config.redirectUri).origin : new URL(request.url).origin;
  const finish = (path: string) => {
    const response = NextResponse.redirect(new URL(path, site), 303);
    // Uso único: o mesmo retorno não vale duas vezes.
    response.cookies.set(STATE_COOKIE, "", { ...STATE_COOKIE_OPTIONS, maxAge: 0 });
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  const member = await checkMember();
  if (member.status !== "ok") return finish("/login?next=/integrations");
  const { supabase, user, access } = member.session;
  if (!access.some((c) => c.permissions.includes("ads.connect"))) return finish("/clients");
  if (!config) return finish("/integrations?erro=failed");
  if (!isValidState(cookie, params.get("state"), user.id)) return finish("/integrations?erro=state");
  const code = params.get("code");
  if (!code) return finish(`/integrations?erro=${params.get("error") === "access_denied" ? "denied" : "failed"}`);

  try {
    const auth = await completeAuthorization(config, code, isWriteState(params.get("state")));
    const { error } = await supabase.rpc("save_meta_connection", {
      p_meta_user_id: auth.metaUserId,
      p_name: auth.name,
      p_expires_at: auth.expiresAt,
      p_ciphertext: sealToken(auth.token, config.tokenKey, auth.metaUserId),
      p_accounts: auth.accounts as unknown as Json,
      p_can_write: auth.canWrite,
    });
    if (error) throw new Error(`banco ${error.code}`);
    return finish("/integrations?conectado=1");
  } catch (error) {
    if (error instanceof ConnectError) return finish(`/integrations?erro=${error.kind}`);
    console.error("[ads] falha ao conectar:", error instanceof Error ? error.message : "desconhecida");
    return finish("/integrations?erro=failed");
  }
}

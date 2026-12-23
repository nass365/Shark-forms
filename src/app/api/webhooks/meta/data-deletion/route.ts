import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMetaConfig } from "@/modules/ads/config";
import { readSignedRequest } from "@/modules/ads/oauth";

/**
 * Chamado pela Meta quando a pessoa pede a exclusão dos dados ou remove o app.
 * Exigido pela Meta. A assinatura prova a origem.
 */
export async function POST(request: Request) {
  const config = getMetaConfig();
  if (!config) return Response.json({ error: "não configurado" }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > 10_000) return Response.json({ error: "pedido grande demais" }, { status: 413 });

  const form = await request.formData().catch(() => null);
  const signed = form?.get("signed_request");
  const metaUserId = typeof signed === "string" ? readSignedRequest(signed, config.appSecret) : null;
  if (!metaUserId) return Response.json({ error: "assinatura inválida" }, { status: 400 });

  const { error } = await createAdminClient().rpc("forget_meta_user", { p_meta_user_id: metaUserId });
  if (error) {
    console.error("[ads] exclusão pedida pela Meta falhou", error.code);
    return Response.json({ error: "tente de novo" }, { status: 500 });
  }
  const confirmation = createHash("sha256").update(`${metaUserId}:${config.appSecret}`).digest("hex").slice(0, 16);
  return Response.json({ url: `${new URL(config.redirectUri).origin}/meta/exclusao-de-dados`, confirmation_code: confirmation });
}

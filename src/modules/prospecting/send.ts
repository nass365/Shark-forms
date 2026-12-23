import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ProspectRow } from "@/types/database";
import { emailConfig, PRIVACY_PATH, siteUrl, whatsappConfig } from "./config";

export type SendKind = "reply" | "first" | "followup" | "human" | "optout";
export type SendResult = { status: "sent" | "failed" | "uncertain" | "refused"; error: string | null };
const REASONS: Record<number, string> = { 131026: "O número não recebe mensagens no WhatsApp", 131047: "Passaram 24 horas: só modelo aprovado", 131049: "O WhatsApp limitou mensagens para este contato", 131050: "O contato bloqueou mensagens de divulgação" };

/** Única saída de mensagens do sistema. O banco libera (ou recusa) antes de qualquer chamada. */
export async function sendMessage(prospect: Pick<ProspectRow, "id" | "phone" | "email" | "name">, channel: "whatsapp" | "email", kind: SendKind, body: string, options: { replyTo?: string; author?: string; to?: string } = {}): Promise<SendResult> {
  const whatsapp = channel === "whatsapp" ? whatsappConfig() : null;
  const email = channel === "email" ? emailConfig() : null;
  if (!whatsapp && !email) return { status: "refused", error: channel === "whatsapp" ? "WhatsApp não configurado na hospedagem" : "E-mail não configurado na hospedagem" };
  const template = channel === "whatsapp" && kind === "first";
  if (template && !whatsapp!.template) return { status: "refused", error: "Falta o modelo aprovado do WhatsApp. Peça para a clínica escrever primeiro para o número da agência" };
  const to = options.to ?? (channel === "whatsapp" ? prospect.phone : prospect.email);
  if (!to) return { status: "refused", error: "Sem contato para este canal" };

  const db = createAdminClient();
  const { data: id, error } = await db.rpc("prospect_claim_send", { p_id: prospect.id, p_channel: channel, p_kind: kind, p_body: body, p_template: template, ...(options.replyTo ? { p_reply_to: options.replyTo } : {}), ...(options.author ? { p_author: options.author } : {}) });
  if (error) {
    if (error.code === "22023" || error.code === "P0002") return { status: "refused", error: error.message };
    throw error;
  }

  let result: { status: "sent" | "failed" | "uncertain"; external?: string; error?: string };
  try {
    const request = whatsapp
      ? { url: whatsapp.url, headers: { Authorization: `Bearer ${whatsapp.token}` }, body: { messaging_product: "whatsapp", recipient_type: "individual", to, ...(template
          ? { type: "template", template: { name: whatsapp.template, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: prospect.name ?? "clínica" }] }] } }
          : { type: "text", text: { preview_url: false, body } }) } }
      : { url: `${email!.url}/emails`, headers: { Authorization: `Bearer ${email!.key}`, "Idempotency-Key": id }, body: {
          from: email!.from, to: [to], subject: kind === "first" ? "Informações que você autorizou por telefone" : "Re: Informações que você autorizou por telefone", text: `${body}\n\n--\nPara não receber mais mensagens, responda PARAR.\nSeus dados: ${siteUrl()}${PRIVACY_PATH}`,
          headers: { "List-Unsubscribe": `<mailto:${/<([^>]+)>/.exec(email!.from)?.[1] ?? email!.from}?subject=PARAR>` } } };
    const response = await fetch(request.url, { method: "POST", headers: { "Content-Type": "application/json", ...(request.headers as Record<string, string>) }, body: JSON.stringify(request.body), signal: AbortSignal.timeout(12_000), cache: "no-store" });
    const data = (await response.json().catch(() => ({}))) as { id?: string; messages?: { id?: string }[]; error?: { code?: number } };
    const external = data.messages?.[0]?.id ?? data.id;
    // Resposta 4xx é recusa certa. O resto pode ter saído: não reenviamos.
    result = response.ok && external ? { status: "sent", external } : response.status >= 400 && response.status < 500 ? { status: "failed", error: REASONS[data.error?.code ?? 0] ?? `O provedor recusou (${data.error?.code ?? response.status})` } : { status: "uncertain", error: "O provedor não confirmou o envio" };
  } catch {
    result = { status: "uncertain", error: "O provedor não confirmou o envio" };
  }
  const { error: finishError } = await db.rpc("prospect_finish_send", { p_message: id, p_status: result.status, ...(result.external ? { p_external_id: result.external } : {}), ...(result.error ? { p_error: result.error } : {}) });
  if (finishError) throw finishError;
  return { status: result.status, error: result.error ?? null };
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const validWhatsappSignature = (raw: string, header: string | null, appSecret: string) => same(header ?? "", `sha256=${createHmac("sha256", appSecret).update(raw).digest("hex")}`);

/** Assinatura Svix, usada pelo Resend. Recusa avisos com mais de 5 minutos. */
export function validSvixSignature(raw: string, headers: Headers, secret: string, now = Date.now()): boolean {
  const id = headers.get("svix-id");
  const at = headers.get("svix-timestamp");
  if (!id || !at || !/^\d+$/.test(at) || Math.abs(now / 1000 - Number(at)) > 300) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${at}.${raw}`).digest("base64");
  return (headers.get("svix-signature") ?? "").split(" ").some((s) => same(s.replace(/^v1,/, ""), expected));
}

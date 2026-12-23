import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfig } from "@/modules/prospecting/config";
import { handleProspect } from "@/modules/prospecting/run";
import { validSvixSignature } from "@/modules/prospecting/send";

export const maxDuration = 60;
const DELIVERY: Record<string, string> = { "email.delivered": "delivered", "email.bounced": "failed", "email.complained": "complained" };

/** Avisos do Resend: respostas recebidas, devoluções e marcações de spam. */
export async function POST(request: Request) {
  const config = emailConfig();
  if (!config) return new Response("Não encontrado", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) return new Response("grande demais", { status: 413 });
  const raw = await request.text();
  if (!validSvixSignature(raw, request.headers, config.webhookSecret)) return new Response("assinatura inválida", { status: 401 });
  const event = JSON.parse(raw) as { type?: string; data?: { email_id?: string; from?: string; subject?: string } };
  const id = event.data?.email_id;
  if (!id || !/^[\w-]{1,80}$/.test(id)) return new Response("ok");
  const db = createAdminClient();

  const delivery = DELIVERY[event.type ?? ""];
  if (delivery) {
    const { error } = await db.rpc("prospect_delivery", { p_external_id: id, p_status: delivery, ...(delivery === "failed" ? { p_error: "E-mail devolvido" } : {}) });
    return error ? new Response("tente de novo", { status: 500 }) : new Response("ok");
  }
  if (event.type !== "email.received") return new Response("ok");

  // O aviso traz só o cabeçalho: o texto vem da API.
  const response = await fetch(`${config.url}/emails/receiving/${id}`, { headers: { Authorization: `Bearer ${config.key}` }, signal: AbortSignal.timeout(10_000), cache: "no-store" }).catch(() => null);
  if (!response?.ok) return new Response("tente de novo", { status: 500 });
  const mail = (await response.json()) as { from?: string; subject?: string; text?: string | null; headers?: Record<string, string> };
  const from = /<([^>]+)>/.exec(mail.from ?? "")?.[1] ?? mail.from ?? "";
  // Resposta automática de férias não é conversa.
  if (Object.entries(mail.headers ?? {}).some(([k, v]) => k.toLowerCase() === "auto-submitted" && v !== "no")) return new Response("ok");
  const body = /^\s*(parar|unsubscribe)\s*$/i.test(mail.subject ?? "") ? "PARAR" : mail.text?.trim() || "[e-mail sem texto]";
  const { data, error } = await db.rpc("prospect_inbound", { p_channel: "email", p_address: from, p_external_id: id, p_body: body });
  if (error) return new Response("tente de novo", { status: 500 });
  if (data) {
    after(async () => {
      const { data: message } = await db.from("prospect_messages").select("prospect_id").eq("id", data).single();
      if (message) await handleProspect(message.prospect_id).catch((e) => console.error("[prospecção] resposta", (e as { code?: string }).code ?? "erro"));
    });
  }
  return new Response("ok");
}

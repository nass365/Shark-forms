import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, findPublishedForm, jsonError, readJson } from "@/lib/public-api";
import { rateLimit } from "@/lib/rate-limit";
import { eventPayloadSchema } from "@/lib/validation/public-api";
import { verifyFormToken } from "@/lib/form-token";
import { guardSubmission } from "@/lib/submission-guard";

/**
 * POST /api/public/forms/:slug/events
 * Funil interno: view (formulário exibido) e start (primeira interação).
 * Um evento de cada tipo por sessão (idempotente). "complete" só é gravado
 * pelo endpoint de respostas, depois de uma conclusão válida.
 * Não usa cookies nem envia nada a terceiros.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  if (!(await rateLimit("events", clientIp(request), 120, 60_000))) {
    return jsonError(429, "Muitas requisições. Tente novamente em instantes.");
  }

  const body = await readJson(request);
  if (!body.ok) return body.response;

  const parsed = eventPayloadSchema.safeParse(body.data);
  if (!parsed.success) return jsonError(400, "Dados inválidos", parsed.error.flatten().fieldErrors);

  try {
    const form = await findPublishedForm(slug);
    if (!form) return jsonError(404, "Formulário não encontrado");

    // Só quem abriu a página pública conta no funil.
    const decision = guardSubmission({ token: verifyFormToken(form.id, parsed.data.token), honeypot: undefined, completing: false, minFillMs: 0 });
    if (decision.action === "reject") return jsonError(decision.status, decision.error);

    const db = createAdminClient();
    const { error } = await db.from("form_events").upsert(
      { form_id: form.id, session_id: parsed.data.sessionId, event_type: parsed.data.type, utm_id: parsed.data.utm?.id || null, utm_campaign: parsed.data.utm?.campaign || null },
      { onConflict: "form_id,session_id,event_type", ignoreDuplicates: true },
    );
    if (error) throw error;

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[events] falha ao registrar evento", error);
    return jsonError(500, "Erro interno");
  }
}

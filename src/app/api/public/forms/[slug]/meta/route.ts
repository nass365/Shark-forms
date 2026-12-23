import { NextResponse } from "next/server";
import { clientIp, findPublishedForm, jsonError, publicFormUrl, readJson } from "@/lib/public-api";
import { rateLimit } from "@/lib/rate-limit";
import { metaEventPayloadSchema } from "@/lib/validation/public-api";
import { verifyFormToken } from "@/lib/form-token";
import { guardSubmission } from "@/lib/submission-guard";
import { eventIds } from "@/lib/tracking/settings";
import { browserMirrorEvent, dispatchAfterResponse } from "@/lib/tracking/server-events";

/**
 * POST /api/public/forms/:slug/meta
 * Espelha PageView/ViewContent do Pixel pela Conversions API, com o mesmo
 * event_id (o Meta deduplica). Lead e Contact NÃO passam por aqui: são
 * enviados pelo servidor somente quando uma resposta é concluída.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ip = clientIp(request);

  if (!(await rateLimit("meta", ip, 30, 60_000))) return jsonError(429, "Muitas requisições.");

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = metaEventPayloadSchema.safeParse(body.data);
  if (!parsed.success) return jsonError(400, "Dados inválidos");
  const { sessionId, token, eventName, eventId, tracking } = parsed.data;

  // ViewContent sempre usa o ID da sessão: impede inflar eventos com IDs arbitrários.
  if (eventName === "ViewContent" && eventId !== eventIds.viewContent(sessionId)) return jsonError(400, "event_id inválido");
  if (eventName === "PageView" && !eventId.startsWith("pv.")) return jsonError(400, "event_id inválido");

  try {
    const form = await findPublishedForm(slug);
    if (!form) return jsonError(404, "Formulário não encontrado");

    const decision = guardSubmission({ token: verifyFormToken(form.id, token), honeypot: undefined, completing: false, minFillMs: 0 });
    if (decision.action === "reject") return jsonError(decision.status, decision.error);

    const batch = browserMirrorEvent(
      form,
      eventName,
      eventId,
      { ip: ip === "unknown" ? null : ip, userAgent: request.headers.get("user-agent"), fbp: tracking.fbp, fbc: tracking.fbc, consent: tracking.consent },
      publicFormUrl(request, slug),
    );
    dispatchAfterResponse(batch, eventName);
    return NextResponse.json({ ok: true, forwarded: batch !== null });
  } catch (error) {
    console.error("[meta] falha ao processar evento", error);
    return jsonError(500, "Erro interno");
  }
}

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, findPublishedForm, jsonError, publicFormUrl, readJson } from "@/lib/public-api";
import { rateLimit } from "@/lib/rate-limit";
import { completionServerEvents, dispatchAfterResponse } from "@/lib/tracking/server-events";
import { responsePayloadSchema } from "@/lib/validation/public-api";
import { parseFormSchema } from "@/lib/form-schema/schema";
import { validateAnswers } from "@/lib/form-schema/answers";
import { hashIp, MAX_COMPLETIONS_PER_IP_HOUR, MIN_FILL_MS, verifyFormToken } from "@/lib/form-token";
import { guardSubmission } from "@/lib/submission-guard";
import { processIntakeAfterResponse } from "@/modules/crm/intake";

const UNIQUE_VIOLATION = "23505";

/**
 * POST /api/public/forms/:slug/responses
 *
 * Cria ou atualiza a resposta da sessão do visitante.
 * - Valida as respostas contra o schema PUBLICADO (nunca o rascunho).
 * - Exige o token anti-spam emitido pela página; honeypot e tempo mínimo.
 * - Idempotente: reenviar uma resposta já concluída (clique duplo, nova
 *   tentativa após falha de rede) devolve sucesso sem duplicar nem alterar.
 * - Uma resposta concluída nunca volta a "parcial".
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ip = clientIp(request);

  if (!(await rateLimit("responses", ip, 60, 60_000))) {
    return jsonError(429, "Muitas requisições. Tente novamente em instantes.");
  }

  const body = await readJson(request);
  if (!body.ok) return body.response;

  const parsed = responsePayloadSchema.safeParse(body.data);
  if (!parsed.success) return jsonError(400, "Dados inválidos", parsed.error.flatten().fieldErrors);
  const { sessionId, status, answers: rawAnswers, metadata, token, website, tracking } = parsed.data;
  const completing = status === "completed";

  try {
    const form = await findPublishedForm(slug);
    if (!form) return jsonError(404, "Formulário não encontrado");

    const db = createAdminClient();
    const ipHash = hashIp(ip);

    let recentCompletions: number | undefined;
    if (completing) {
      const { count, error } = await db
        .from("responses")
        .select("id", { count: "exact", head: true })
        .eq("form_id", form.id)
        .eq("status", "completed")
        .eq("metadata->>ip_hash", ipHash)
        .gte("completed_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
      if (error) throw error;
      recentCompletions = count ?? 0;
    }

    const decision = guardSubmission({
      token: verifyFormToken(form.id, token),
      honeypot: website,
      completing,
      minFillMs: MIN_FILL_MS,
      recentCompletionsFromIp: recentCompletions,
      maxCompletionsPerIp: MAX_COMPLETIONS_PER_IP_HOUR,
    });
    if (decision.action === "drop") return NextResponse.json({ ok: true, id: null });
    if (decision.action === "reject") return jsonError(decision.status, decision.error);

    const schema = parseFormSchema(form.published_schema);
    if (!schema) {
      console.error("[responses] schema publicado inválido", form.id);
      return jsonError(500, "Formulário indisponível");
    }

    const validation = validateAnswers(schema, rawAnswers, {
      complete: completing,
      filePathPrefix: `${form.id}/${sessionId}/`,
    });
    if (!validation.ok) return jsonError(422, "Respostas inválidas", validation.errors);

    const completedAt = completing ? new Date().toISOString() : null;
    // Lead/Contact pela Conversions API: só após uma conclusão nova e válida.
    const sendConversions = (responseId: string) =>
      dispatchAfterResponse(
        completionServerEvents(
          form,
          schema,
          validation.answers,
          responseId,
          {
            ip: ip === "unknown" ? null : ip,
            userAgent: request.headers.get("user-agent"),
            fbp: tracking?.fbp,
            fbc: tracking?.fbc,
            consent: tracking?.consent === true,
          },
          publicFormUrl(request, slug),
        ),
        "lead",
      );
    const fullMetadata = {
      ...(metadata ?? {}),
      ip_hash: ipHash,
      user_agent: request.headers.get("user-agent")?.slice(0, 500) ?? undefined,
    };

    // Duas tentativas: se outra requisição da mesma sessão criar a linha entre
    // a leitura e a inserção (índice único form_id+session_id), cai na atualização.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data: existing, error: findError } = await db
        .from("responses")
        .select("id, status")
        .eq("form_id", form.id)
        .eq("session_id", sessionId)
        .maybeSingle();
      if (findError) throw findError;

      if (existing) {
        if (existing.status === "completed") {
          return NextResponse.json({ ok: true, id: existing.id, duplicate: true });
        }
        const { data: updated, error } = await db
          .from("responses")
          .update({ answers: validation.answers, status, completed_at: completedAt })
          .eq("id", existing.id)
          .eq("status", "in_progress") // nunca rebaixa uma resposta concluída
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!updated) return NextResponse.json({ ok: true, id: existing.id, duplicate: true });
        if (completing) {
          await recordCompletion(db, form.id, sessionId);
          sendConversions(existing.id);
          processIntakeAfterResponse();
        }
        return NextResponse.json({ ok: true, id: existing.id });
      }

      const { data, error } = await db
        .from("responses")
        .insert({
          form_id: form.id,
          session_id: sessionId,
          answers: validation.answers,
          status,
          metadata: fullMetadata,
          completed_at: completedAt,
        })
        .select("id")
        .single();
      if (!error) {
        if (completing) {
          await recordCompletion(db, form.id, sessionId);
          sendConversions(data.id);
          processIntakeAfterResponse();
        }
        return NextResponse.json({ ok: true, id: data.id });
      }
      if (error.code !== UNIQUE_VIOLATION) throw error;
    }
    return jsonError(409, "Não foi possível registrar a resposta. Tente novamente.");
  } catch (error) {
    console.error("[responses] falha ao gravar resposta", error);
    return jsonError(500, "Erro interno");
  }
}

async function recordCompletion(db: ReturnType<typeof createAdminClient>, formId: string, sessionId: string) {
  const { error } = await db
    .from("form_events")
    .upsert(
      { form_id: formId, session_id: sessionId, event_type: "complete" },
      { onConflict: "form_id,session_id,event_type", ignoreDuplicates: true },
    );
  if (error) console.error("[responses] falha ao registrar evento de conclusão", error);
}

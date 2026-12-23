import { NextResponse } from "next/server";
import { z } from "zod";
import { nanoid } from "nanoid";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, findPublishedForm, jsonError, readJson } from "@/lib/public-api";
import { rateLimit } from "@/lib/rate-limit";
import { formTokenSchema, sessionIdSchema } from "@/lib/validation/public-api";
import { verifyFormToken } from "@/lib/form-token";
import { guardSubmission } from "@/lib/submission-guard";
import { parseFormSchema } from "@/lib/form-schema/schema";
import { isAllowedFileType, sanitizeFileName } from "@/lib/form-schema/files";

const payloadSchema = z.object({
  sessionId: sessionIdSchema,
  blockId: z.string().min(1).max(64),
  fileName: z.string().min(1).max(255),
  fileSize: z.number().int().positive(),
  fileType: z.string().min(1).max(200),
  token: formTokenSchema.optional(),
});

/**
 * POST /api/public/forms/:slug/uploads
 * Gera uma URL assinada de envio para UM arquivo de uma pergunta de upload.
 * Tipo e tamanho são validados contra a pergunta publicada; o caminho fica
 * preso a formulário/sessão/pergunta, o que impede referenciar arquivos alheios.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  if (!(await rateLimit("uploads", clientIp(request), 20, 60_000))) {
    return jsonError(429, "Muitos envios. Tente novamente em instantes.");
  }

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = payloadSchema.safeParse(body.data);
  if (!parsed.success) return jsonError(400, "Dados inválidos", parsed.error.flatten().fieldErrors);
  const { sessionId, blockId, fileName, fileSize, fileType, token } = parsed.data;

  try {
    const form = await findPublishedForm(slug);
    if (!form) return jsonError(404, "Formulário não encontrado");

    // Só quem abriu a página pública recebe URL de envio (evita uso do storage por robôs).
    const decision = guardSubmission({ token: verifyFormToken(form.id, token), honeypot: undefined, completing: false, minFillMs: 0 });
    if (decision.action === "reject") return jsonError(decision.status, decision.error);
    const schema = parseFormSchema(form.published_schema);
    const block = schema?.blocks.find((b) => b.id === blockId);
    if (!block || block.type !== "file_upload") return jsonError(400, "Pergunta inválida");

    if (fileSize > block.properties.maxSizeMb * 1024 * 1024) {
      return jsonError(413, `O arquivo deve ter até ${block.properties.maxSizeMb} MB`);
    }
    if (!isAllowedFileType(fileType, block.properties.accept)) return jsonError(415, "Tipo de arquivo não permitido");

    const path = `${form.id}/${sessionId}/${blockId}/${nanoid(8)}-${sanitizeFileName(fileName)}`;
    const db = createAdminClient();
    const { data, error } = await db.storage.from("form-uploads").createSignedUploadUrl(path);
    if (error) throw error;

    return NextResponse.json({ ok: true, path: data.path, token: data.token });
  } catch (error) {
    console.error("[uploads] falha ao gerar URL de envio", error);
    return jsonError(500, "Erro interno");
  }
}

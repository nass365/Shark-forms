"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin, UnauthorizedError } from "@/lib/auth";
import { uuidSchema } from "@/lib/validation/forms";
import { isFileAnswer } from "@/lib/form-schema/files";
import type { ActionResult } from "@/lib/action-result";

/** Exclui a resposta e os arquivos que o respondente enviou com ela. */
export async function deleteResponse(id: string): Promise<ActionResult> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();

    const { data: existing, error: readError } = await supabase.from("responses").select("answers").eq("id", id).maybeSingle();
    if (readError) throw readError;
    if (!existing) return { ok: false, error: "Resposta não encontrada" };

    const { error, count } = await supabase.from("responses").delete({ count: "exact" }).eq("id", id);
    if (error) throw error;
    if (!count) return { ok: false, error: "Resposta não encontrada" };

    const answers = (existing.answers ?? {}) as Record<string, unknown>;
    const paths = Object.values(answers)
      .filter((v): v is unknown[] => Array.isArray(v))
      .flat()
      .filter(isFileAnswer)
      .map((f) => f.path);
    if (paths.length > 0) {
      const { error: storageError } = await supabase.storage.from("form-uploads").remove(paths);
      if (storageError) console.error("Resposta excluída, mas houve falha ao remover arquivos", storageError);
    }

    revalidatePath("/", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    if (error instanceof UnauthorizedError) return { ok: false, error: "Acesso não autorizado" };
    console.error("Erro ao excluir resposta", error);
    return { ok: false, error: "Erro ao excluir resposta" };
  }
}

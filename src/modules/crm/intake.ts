import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Transforma em lead, logo após responder ao visitante, o que está na fila.
 * É só velocidade: a garantia é a tarefa agendada no banco. Por isso uma falha
 * aqui nunca chega ao visitante.
 */
export function processIntakeAfterResponse() {
  try {
    after(async () => {
      const { error } = await createAdminClient().rpc("process_crm_intake", {});
      if (error) console.error("[crm] fila de respostas", error.code, error.message);
    });
  } catch (error) {
    console.error("[crm] não foi possível agendar a fila", error);
  }
}

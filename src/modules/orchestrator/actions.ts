"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { assertAgency, type MemberSession } from "@/lib/auth";
import { actionError } from "@/modules/core/errors";
import { STATUS } from "./model";
import { runTask } from "./run";

const id = z.uuid();
const agent = z.enum(["researcher", "sdr", "analyst", "optimizer"]);

/** O banco confere de novo quem pode: aqui só validamos a forma dos dados. */
async function act<S extends z.ZodType, T = undefined>(schema: S, raw: unknown, fallback: string, run: (db: MemberSession["supabase"], data: z.output<S>) => Promise<T>): Promise<ActionResult<T>> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos" };
  try {
    const data = await run((await assertAgency()).supabase, parsed.data);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    return actionError(error, fallback);
  }
}
const check = ({ error }: { error: unknown }): undefined => { if (error) throw error; };

/** O que aconteceu ao rodar agora, em uma frase. */
const outcome = (status: string | null) => (status === null ? "Ficou na fila ou foi bloqueada. Veja a tarefa." : `Resultado: ${(STATUS[status as keyof typeof STATUS]?.label ?? status).toLowerCase()}`);

export async function decideTask(taskId: string, approve: boolean, note = ""): Promise<ActionResult<string>> {
  return act(z.object({ taskId: id, approve: z.boolean(), note: z.string().max(500) }), { taskId, approve, note }, "Erro ao decidir", async (db, d) => {
    check(await db.rpc("agent_decide", { p_task: d.taskId, p_approve: d.approve, p_note: d.note }));
    return d.approve ? outcome(await runTask(d.taskId)) : "Tarefa recusada";
  });
}
export async function retryTask(taskId: string): Promise<ActionResult<string>> {
  return act(id, taskId, "Erro ao repetir", async (db, task) => {
    check(await db.rpc("agent_retry", { p_task: task }));
    return outcome(await runTask(task));
  });
}
export async function cancelTask(taskId: string): Promise<ActionResult> {
  return act(id, taskId, "Erro ao cancelar", async (db, task) => check(await db.rpc("agent_cancel", { p_task: task })));
}
export async function saveAgent(agentId: string, mode: string, max: string): Promise<ActionResult> {
  return act(z.object({ agentId: agent, mode: z.enum(["auto", "approval", "off"]), max: z.coerce.number({ error: "Informe um número" }).int("Use um número inteiro").min(1, "Mínimo: 1").max(1000, "Máximo: 1000") }), { agentId, mode, max }, "Erro ao salvar o agente",
    async (db, d) => check(await db.rpc("save_agent", { p_agent: d.agentId, p_mode: d.mode, p_max: d.max })));
}
export async function setPermission(agentId: string, capability: string, granted: boolean): Promise<ActionResult> {
  return act(z.object({ agentId: agent, capability: z.string().max(40), granted: z.boolean() }), { agentId, capability, granted }, "Erro ao mudar a permissão",
    async (db, d) => check(await db.rpc("set_agent_permission", { p_agent: d.agentId, p_capability: d.capability, p_granted: d.granted })));
}
export async function setClientPause(agentId: string, clientId: string, paused: boolean): Promise<ActionResult> {
  return act(z.object({ agentId: z.enum(["analyst", "optimizer"]), clientId: id, paused: z.boolean() }), { agentId, clientId, paused }, "Erro ao mudar a pausa",
    async (db, d) => check(await db.rpc("set_agent_client_pause", { p_agent: d.agentId, p_client: d.clientId, p_paused: d.paused })));
}
export async function setCentralStopped(stopped: boolean): Promise<ActionResult> {
  return act(z.boolean(), stopped, "Erro ao mudar a parada geral", async (db, stop) => check(await db.rpc(stop ? "orchestrator_stop" : "orchestrator_resume")));
}

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { writesEnabled } from "@/modules/ads/config";
import type { AdAccount } from "@/modules/ads/data";
import { MetaError } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { runAgentAnalysis } from "@/modules/analysis/data";
import { evaluateAccount, runAutonomy } from "@/modules/optimizer/evaluate";
import { handleProspect, honorOptOut, outreach, research } from "@/modules/prospecting/run";
import type { Json } from "@/types/database";

type Db = ReturnType<typeof createAdminClient>;
type Task = { id: string; kind: string; client_id: string | null; subject: string; token: string };
type Done = { summary: string; result?: Record<string, number | string> };
/** Falha com texto próprio para a tela. `retry`: vale tentar de novo sozinho. */
class TaskError extends Error {
  constructor(message: string, readonly retry = false) { super(message); }
}

/** A conta é lida de novo e precisa continuar sendo do cliente da tarefa. */
async function accountOf(db: Db, task: Task): Promise<AdAccount> {
  const { data, error } = await db.from("ad_accounts").select("*").eq("id", task.subject).eq("client_id", task.client_id!).eq("available", true).maybeSingle();
  if (error) throw error;
  if (!data) throw new TaskError("A conta de anúncios não está mais ligada a este cliente");
  return data;
}

async function handOff(db: Db, task: Task, kind: string) {
  const { error } = await db.rpc("agent_hand_off", { p_parent: task.id, p_kind: kind });
  if (error) throw error;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Um tipo de tarefa, uma função. O que não está aqui nenhum agente faz. */
const HANDLERS: Record<string, (db: Db, task: Task) => Promise<Done>> = {
  "intake.process": async (db) => {
    const { data, error } = await db.rpc("process_crm_intake", { p_limit: 100 });
    if (error) throw error;
    return { summary: `${plural(data, "resposta virou", "respostas viraram")} lead`, result: { processed: data } };
  },
  "sdr.reply": async (_, task) => {
    await handleProspect(task.subject);
    return { summary: "Conversa atendida" };
  },
  "sdr.outreach": async () => {
    const sent = await outreach();
    return { summary: plural(sent, "mensagem autorizada enviada", "mensagens autorizadas enviadas"), result: { sent } };
  },
  "researcher.search": async () => {
    const r = await research(20_000);
    return { summary: `${plural(r.found, "clínica nova", "clínicas novas")}, ${plural(r.qualified, "qualificada", "qualificadas")}. ${r.stopped}`, result: r };
  },
  "optimizer.evaluate": async (db, task) => {
    const run = await evaluateAccount(await accountOf(db, task), "scheduled", null);
    const [{ data: saved, error }, { data: settings, error: settingsError }] = await Promise.all([
      db.from("optimizer_runs").select("created_count").eq("id", run).single(),
      db.from("optimizer_settings").select("mode").eq("client_id", task.client_id!).maybeSingle(),
    ]);
    if (error ?? settingsError) throw error ?? settingsError;
    if (settings?.mode === "autonomy" && writesEnabled()) await handOff(db, task, "optimizer.execute");
    return { summary: saved!.created_count ? plural(saved!.created_count, "proposta nova", "propostas novas") : "Nenhuma proposta nova", result: { run, proposals: saved!.created_count } };
  },
  "optimizer.execute": async (db, task) => {
    const { executed, problem } = await runAutonomy(await accountOf(db, task));
    if (problem) throw new TaskError(`${plural(executed, "alteração feita", "alterações feitas")} antes do problema: ${problem}`);
    return { summary: plural(executed, "alteração automática feita", "alterações automáticas feitas"), result: { executed } };
  },
  "analyst.analyze": async (db, task) => {
    const { id, result } = await runAgentAnalysis(await accountOf(db, task));
    const problems = result.campaigns.reduce((n, c) => n + c.problems.length, 0);
    if (problems) await handOff(db, task, "optimizer.evaluate");
    return { summary: `${plural(result.campaigns.length, "campanha analisada", "campanhas analisadas")}, ${plural(problems, "problema", "problemas")}`, result: { analysis: id, problems } };
  },
  "supervisor.report": async (db, task) => {
    const { error } = await db.rpc("orchestrator_save_report", { p_since: task.subject });
    if (error) throw error;
    return { summary: "Relatório da semana gravado" };
  },
};

/** Texto para a tela. Mensagem do Postgres pode ter dado pessoal: fica só o código. */
function describe(e: unknown): { text: string; retry: boolean } {
  if (e instanceof TaskError) return { text: e.message, retry: e.retry };
  if (e instanceof MetaError) return { text: META_ERROR_TEXT[e.kind], retry: e.kind === "rate_limit" || e.kind === "unavailable" };
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  if (code === "22023" && message) return { text: message, retry: false };
  return { text: `Erro inesperado${code ? ` (código ${code})` : ""}`, retry: true };
}

async function execute(db: Db, task: Task): Promise<string> {
  let args: { p_ok: boolean; p_summary?: string; p_result?: Json; p_error?: string; p_retry?: boolean };
  try {
    const handler = HANDLERS[task.kind];
    if (!handler) throw new TaskError("Tarefa sem executor");
    const { summary, result } = await handler(db, task);
    args = { p_ok: true, p_summary: summary, p_result: result ?? {} };
  } catch (e) {
    const { text, retry } = describe(e);
    console.error("[central]", task.kind, e instanceof Error ? e.message : (e as { code?: string })?.code);
    args = { p_ok: false, p_error: text, p_retry: retry };
  }
  const { data, error } = await db.rpc("agent_finish", { p_task: task.id, p_token: task.token, ...args });
  if (error) throw error;
  return data;
}

async function claim(db: Db, seconds: number, id?: string): Promise<Task | null> {
  const { data, error } = await db.rpc("agent_claim", { p_max_seconds: Math.floor(seconds), ...(id ? { p_task: id } : {}) });
  if (error) throw error;
  return data as Task | null;
}

/** Roda uma tarefa específica agora (aprovada ou repetida por uma pessoa). Null: não pôde começar. */
export async function runTask(id: string): Promise<string | null> {
  const db = createAdminClient();
  const task = await claim(db, 60, id);
  return task ? execute(db, task) : null;
}

/** Distribui e executa até acabar o trabalho ou o tempo. O que sobrar fica na fila. */
export async function runOrchestrator(budgetMs = 50_000): Promise<{ planned: number; tasks: { kind: string; status: string }[] }> {
  const started = Date.now();
  const left = () => (budgetMs - (Date.now() - started)) / 1000;
  const db = createAdminClient();
  const { data: planned, error } = await db.rpc("orchestrator_plan");
  if (error) throw error;
  const tasks: { kind: string; status: string }[] = [];
  while (left() >= 5) {
    const task = await claim(db, left());
    if (!task) break;
    tasks.push({ kind: task.kind, status: await execute(db, task) });
  }
  // Com o SDR desligado ou no limite, as mensagens recebidas vão para uma pessoa.
  const { data: pending, error: pendingError } = await db.from("prospect_messages").select("prospect_id").eq("direction", "in").is("handled_at", null).order("created_at").limit(20);
  if (pendingError) throw pendingError;
  await answerProspects(pending.map((p) => p.prospect_id), () => left() < 5);
  return { planned, tasks };
}

/**
 * Mensagem recebida: vira tarefa do SDR e roda na hora. Nunca lança erro: quem
 * chama já respondeu ao WhatsApp, e a rotina tenta de novo.
 */
export async function answerProspects(ids: string[], outOfTime = () => false): Promise<void> {
  const db = createAdminClient();
  for (const id of new Set(ids)) {
    if (outOfTime()) return;
    try {
      const { error } = await db.rpc("agent_enqueue", { p_kind: "sdr.reply", p_client: null, p_subject: id, p_origin: "event" });
      if (error) throw error;
      const { data: open, error: openError } = await db.from("agent_tasks").select("id, status, not_before").eq("kind", "sdr.reply").eq("subject", id).in("status", ["waiting", "queued", "running"]).maybeSingle();
      if (openError) throw openError;
      if (open?.status === "running") continue;
      if (open?.status === "waiting") { await honorOptOut(id); continue; }
      let outcome = open ? await runTask(open.id) : null;
      // Chegou outra mensagem durante o atendimento.
      for (let again = 0; outcome === "queued" && again < 3; again++) {
        const next = await runTask(open!.id);
        // Falhou e tem nova tentativa marcada: espera a hora dela.
        if (next === null) break;
        outcome = next;
      }
      if (outcome !== null || (open && Date.parse(open.not_before) > Date.now())) continue;
      // O agente não pôde agir. As travas impedem o envio, e a conversa passa para uma pessoa.
      await handleProspect(id);
    } catch (e) {
      console.error("[central] mensagem recebida", (e as { code?: string }).code ?? "erro");
    }
  }
}

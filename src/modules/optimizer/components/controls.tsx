"use client";

import { useState, type ReactNode } from "react";
import { Check, OctagonX, Play, ScanSearch, SearchCheck, Undo2, X } from "lucide-react";
import type { ActionResult } from "@/lib/action-result";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/modules/core/components/form-kit";
import { checkAction, decideAction, evaluateNow, setStopped, undoAction } from "../actions";

type Outcome = { status: string; error: string | null } | null;
/** Só é sucesso se a Meta confirmou: o resto aparece como erro, com o motivo. */
const settle = (result: ActionResult<Outcome>): ActionResult<unknown> =>
  result.ok && result.data && result.data.status !== "executed" ? { ok: false, error: result.data.error ?? "A alteração não foi feita." } : result;

function Confirm({ open, onOpenChange, title, description, action, destructive, pending, onConfirm, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; action: string; destructive?: boolean; pending: boolean; onConfirm: () => void; children?: ReactNode;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : undefined} disabled={pending} onClick={onConfirm}>{pending ? <Spinner /> : null} {action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function EvaluateButton({ clientId, accountId }: { clientId: string; accountId: string }) {
  const { pending, run } = useAction();
  return <Button disabled={pending} onClick={() => run(() => evaluateNow(clientId, accountId), "Avaliação concluída. Nada mudou na Meta.")}>{pending ? <Spinner /> : <ScanSearch />} Avaliar agora</Button>;
}

export function DecideButtons({ clientId, actionId, title, change, executable, blocked }: { clientId: string; actionId: string; title: string; change: string | null; executable: boolean; blocked: boolean }) {
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const { pending, run } = useAction();
  const approving = open === "approve";
  const decide = (approve: boolean) =>
    run(async () => {
      const result = settle(await decideAction(clientId, actionId, approve, note));
      // A proposta já foi decidida mesmo quando a Meta não aplicou: fecha para mostrar o motivo no histórico.
      if (!result.ok) setOpen(null);
      return result;
    }, approve ? (executable ? "Alteração feita e conferida na Meta" : "Recomendação aceita") : "Recusada. Não volta por 14 dias.", () => setOpen(null));
  return (
    <div className="flex flex-wrap gap-2">
      {executable ? <Button size="sm" disabled={blocked || pending} onClick={() => setOpen("approve")}><Check /> Aprovar</Button> : <Button size="sm" variant="outline" disabled={pending} onClick={() => decide(true)}>{pending ? <Spinner /> : <Check />} Vou fazer</Button>}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen("reject")}><X /> Recusar</Button>
      <Confirm
        open={open !== null} onOpenChange={(o) => !o && setOpen(null)} pending={pending} destructive={!approving}
        title={approving ? `${title}?` : "Recusar esta proposta?"}
        description={approving ? `${change} A alteração vale imediatamente na conta real da Meta e fica registrada em seu nome.` : "Nada muda na Meta. A mesma proposta não volta por 14 dias."}
        action={approving ? "Aprovar e executar" : "Recusar"} onConfirm={() => decide(approving)}
      >
        <div className="space-y-2">
          <Label htmlFor={`nota-${actionId}`}>Motivo (opcional)</Label>
          <Textarea id={`nota-${actionId}`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Confirm>
    </div>
  );
}

export function UndoButton({ clientId, actionId, change }: { clientId: string; actionId: string; change: string }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Undo2 /> Desfazer</Button>
      <Confirm
        open={open} onOpenChange={setOpen} pending={pending} title="Desfazer esta alteração?" action="Desfazer"
        description={`${change} Só acontece se ninguém tiver mudado o valor na Meta depois. O que já foi gasto não volta.`}
        onConfirm={() => run(async () => { const r = settle(await undoAction(clientId, actionId)); if (!r.ok) setOpen(false); return r; }, "Valor anterior restaurado e conferido", () => setOpen(false))}
      />
    </>
  );
}

export function CheckButton({ clientId, actionId }: { clientId: string; actionId: string }) {
  const { pending, run } = useAction();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() => run(async () => settle(await checkAction(clientId, actionId)), "A Meta confirmou a alteração")}>{pending ? <Spinner /> : <SearchCheck />} Conferir</Button>;
}

/** clientId null: todos os clientes. */
export function StopButton({ clientId, stopped }: { clientId: string | null; stopped: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  const where = clientId ? "deste cliente" : "de todos os clientes";
  return (
    <>
      <Button variant={stopped ? "outline" : "destructive"} onClick={() => setOpen(true)}>{stopped ? <Play /> : <OctagonX />} {stopped ? "Religar" : clientId ? "Parar tudo" : "Parar todos os clientes"}</Button>
      <Confirm
        open={open} onOpenChange={setOpen} pending={pending} destructive={!stopped} action={stopped ? "Religar" : "Parar agora"}
        title={stopped ? `Religar as alterações ${where}?` : `Parar todas as alterações ${where}?`}
        description={stopped
          ? "Volta no modo Aprovação. Se a autonomia estava ligada, precisa ser religada nas regras."
          : "O sistema deixa de alterar qualquer coisa na Meta, inclusive desfazer. As campanhas continuam rodando como estão: para pausá-las, use o Gerenciador de Anúncios."}
        onConfirm={() => run(() => setStopped(clientId, !stopped), stopped ? "Alterações religadas" : "Parada de emergência ligada", () => setOpen(false))}
      />
    </>
  );
}

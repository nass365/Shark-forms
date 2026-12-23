"use client";

import { useState, useTransition } from "react";
import { Check, OctagonX, Play, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Confirm } from "@/modules/core/components/confirm";
import { FormField, OptionSelect, useAction } from "@/modules/core/components/form-kit";
import type { AgentMode } from "@/types/database";
import { cancelTask, decideTask, retryTask, saveAgent, setCentralStopped, setClientPause, setPermission } from "../actions";
import { CAPABILITIES, MODES } from "../model";

export function StopAllButton({ stopped }: { stopped: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <>
      <Button variant={stopped ? "outline" : "destructive"} onClick={() => setOpen(true)}>{stopped ? <Play /> : <OctagonX />} {stopped ? "Religar a central" : "Parar todos os agentes"}</Button>
      <Confirm open={open} onOpenChange={setOpen} pending={pending} destructive={!stopped} action={stopped ? "Religar" : "Parar agora"} title={stopped ? "Religar a central?" : "Parar todos os agentes?"}
        description={stopped ? "Os agentes voltam a receber tarefas. A prospecção e as alterações de campanhas continuam paradas até você religar cada uma na tela dela."
          : "Para pesquisas, mensagens, análises e alterações de campanhas, inclusive as da equipe pelo sistema. As campanhas continuam rodando na Meta, e as respostas dos formulários continuam virando lead."}
        onConfirm={() => run(() => setCentralStopped(!stopped), stopped ? "Central religada" : "Todos os agentes parados", () => setOpen(false))} />
    </>
  );
}

function useTask() {
  const [pending, start] = useTransition();
  const run = (action: () => Promise<ActionResult<string>>) => start(async () => {
    const r = await action();
    if (r.ok) toast.success(r.data); else toast.error(r.error);
  });
  return { pending, run };
}

export function DecisionButtons({ id }: { id: string }) {
  const { pending, run } = useTask();
  return (
    <div className="flex gap-2">
      <Button size="sm" disabled={pending} onClick={() => run(() => decideTask(id, true))}>{pending ? <Spinner /> : <Check />} Aprovar e rodar</Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => decideTask(id, false))}><X /> Recusar</Button>
    </div>
  );
}

export function RetryButton({ id }: { id: string }) {
  const { pending, run } = useTask();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => retryTask(id))}>{pending ? <Spinner /> : <RotateCcw />} Tentar de novo</Button>;
}

export function CancelButton({ id }: { id: string }) {
  const { pending, run } = useAction();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => cancelTask(id), "Tarefa cancelada")}><X /> Cancelar</Button>;
}

const MODE_OPTIONS = Object.entries(MODES).map(([value, label]) => ({ value, label }));
export function AgentForm({ id, mode, max, permissions, disabled }: { id: string; mode: AgentMode; max: number; permissions: { capability: string; granted: boolean }[]; disabled: boolean }) {
  const [value, setValue] = useState<string>(mode);
  const [cap, setCap] = useState(String(max));
  const { pending, run } = useAction();
  return (
    <div className="space-y-4">
      <fieldset disabled={disabled || pending} className="space-y-3">
        <legend className="mb-2 text-sm font-medium">Permissões</legend>
        {permissions.map((p) => (
          <div key={p.capability} className="flex items-center justify-between gap-4">
            <Label htmlFor={`${id}-${p.capability}`} className="font-normal">{CAPABILITIES[p.capability] ?? p.capability}</Label>
            <Switch id={`${id}-${p.capability}`} checked={p.granted} disabled={disabled || pending} onCheckedChange={(on) => run(() => setPermission(id, p.capability, on), on ? "Permissão liberada" : "Permissão retirada")} />
          </div>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-mode`} label="Autonomia"><OptionSelect id={`${id}-mode`} items={MODE_OPTIONS} value={value} onChange={setValue} disabled={disabled} /></FormField>
        <FormField id={`${id}-max`} label="Máximo de tarefas por dia"><Input id={`${id}-max`} type="number" min={1} max={1000} value={cap} onChange={(e) => setCap(e.target.value)} disabled={disabled} /></FormField>
      </div>
      {disabled ? null : <Button size="sm" disabled={pending || (value === mode && cap === String(max))} onClick={() => run(() => saveAgent(id, value, cap), "Agente salvo")}>{pending ? <Spinner /> : null} Salvar</Button>}
    </div>
  );
}

export function ClientPauseSwitch({ agent, client, label, paused }: { agent: string; client: string; label: string; paused: boolean }) {
  const { pending, run } = useAction();
  return <Switch aria-label={label} checked={!paused} disabled={pending} onCheckedChange={(on) => run(() => setClientPause(agent, client, !on), on ? "Agente ligado neste cliente" : "Agente pausado neste cliente")} />;
}

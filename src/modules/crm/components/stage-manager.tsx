"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Settings2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAction } from "@/modules/core/components/form-kit";
import { addStage, deleteStage, renameStage, setStageQualified, shiftStage } from "../actions";
import type { Stage } from "../data";

export function StageManager({ clientId, stages }: { clientId: string; stages: Stage[] }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const { pending, run } = useAction();
  const opened = stages.filter((s) => s.kind === "open");

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Settings2 /> Etapas</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Etapas do funil</DialogTitle>
            <DialogDescription>Valem só para este cliente. As duas últimas encerram o atendimento e podem apenas ser renomeadas. Marque as etapas em que o lead já é considerado qualificado: é o que as análises de campanha contam.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2">
            {stages.map((stage) => {
              const index = opened.indexOf(stage);
              return (
                <li key={stage.id} className="flex items-center gap-1">
                  <Input
                    key={stage.name}
                    defaultValue={stage.name}
                    maxLength={60}
                    aria-label={`Nome da etapa ${stage.name}`}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    onBlur={(e) => {
                      const next = e.target.value.trim();
                      if (!next) e.target.value = stage.name;
                      else if (next !== stage.name) run(() => renameStage(clientId, stage.id, next), "Etapa renomeada");
                    }}
                  />
                  {stage.kind === "open" ? (
                    <>
                      <label className="flex shrink-0 items-center gap-1.5 px-1 text-xs text-muted-foreground"><Checkbox checked={stage.is_qualified} disabled={pending} aria-label={`${stage.name} conta como lead qualificado`} onCheckedChange={(v) => run(() => setStageQualified(clientId, stage.id, v === true), "Etapa atualizada")} /> Qualif.</label>
                      <Button variant="ghost" size="icon-sm" disabled={pending || index === 0} aria-label={`Subir ${stage.name}`} onClick={() => run(() => shiftStage(clientId, stage.id, -1))}><ArrowUp /></Button>
                      <Button variant="ghost" size="icon-sm" disabled={pending || index === opened.length - 1} aria-label={`Descer ${stage.name}`} onClick={() => run(() => shiftStage(clientId, stage.id, 1))}><ArrowDown /></Button>
                      <Button variant="ghost" size="icon-sm" disabled={pending} aria-label={`Excluir ${stage.name}`} onClick={() => run(() => deleteStage(clientId, stage.id), "Etapa excluída")}><Trash2 /></Button>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addStage(clientId, name), "Etapa criada", () => setName("")); }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Nova etapa" aria-label="Nome da nova etapa" />
            <Button type="submit" variant="outline" disabled={pending || !name.trim()}><Plus /> Criar</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

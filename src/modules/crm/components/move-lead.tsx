"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField, OptionSelect, useAction } from "@/modules/core/components/form-kit";
import { moveLead } from "../actions";
import type { Stage } from "../data";

/** Pergunta o motivo antes de marcar como perdido: alimenta o relatório. */
export function LostDialog({ open, name, pending, onCancel, onConfirm }: { open: boolean; name: string; pending: boolean; onCancel: () => void; onConfirm: (reason: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(String(new FormData(e.currentTarget).get("reason") ?? ""));
          }}
        >
          <DialogHeader>
            <DialogTitle>Marcar como perdido</DialogTitle>
            <DialogDescription>{name}. O motivo aparece nos relatórios.</DialogDescription>
          </DialogHeader>
          <FormField id="lost-reason" label="Motivo (opcional)">
            <Input id="lost-reason" name="reason" list="lost-reasons" maxLength={300} autoFocus />
          </FormField>
          <datalist id="lost-reasons">
            {["Preço", "Sem resposta", "Escolheu concorrente", "Sem interesse", "Fora do perfil", "Contato inválido"].map((r) => <option key={r} value={r} />)}
          </datalist>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
            <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Confirmar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StageSelect({ clientId, lead, stages }: { clientId: string; lead: { id: string; name: string; stage_id: string }; stages: Stage[] }) {
  const [losing, setLosing] = useState<string | null>(null);
  const { pending, run } = useAction();
  const move = (stageId: string, lostReason?: string) =>
    run(() => moveLead(clientId, lead.id, { stageId, lostReason }), "Etapa atualizada", () => setLosing(null));

  return (
    <>
      <OptionSelect
        label="Status comercial"
        className="w-full sm:w-52"
        disabled={pending}
        value={lead.stage_id}
        items={stages.map((s) => ({ value: s.id, label: s.name }))}
        onChange={(id) => {
          if (id === lead.stage_id) return;
          if (stages.find((s) => s.id === id)?.kind === "lost") setLosing(id);
          else move(id);
        }}
      />
      <LostDialog open={losing !== null} name={lead.name} pending={pending} onCancel={() => setLosing(null)} onConfirm={(reason) => losing && move(losing, reason)} />
    </>
  );
}

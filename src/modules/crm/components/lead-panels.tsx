"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, FilePlus2, Handshake, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { AppointmentStatus, ProposalStatus } from "@/types/database";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FormField, OptionSelect, useAction, useActionForm } from "@/modules/core/components/form-kit";
import { addActivity, convertLead, createAppointment, createProposal, deleteLead, setAppointmentStatus, setProposalStatus } from "../actions";
import type { Person } from "../data";
import { APPOINTMENT_LABELS, MANUAL_ACTIVITIES, PROPOSAL_LABELS } from "../model";
import { ownerOptions } from "./lead-dialog";

type Ids = { clientId: string; leadId: string };
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

export function ActivityForm({ clientId, leadId }: Ids) {
  const { pending, errors, onSubmit } = useActionForm((v) => addActivity(clientId, leadId, v), (_data, form) => {
    toast.success("Registrado no histórico");
    form.querySelector("textarea")!.value = "";
  });
  return (
    <form onSubmit={onSubmit} className="space-y-2" noValidate>
      <Textarea name="body" rows={3} maxLength={5000} aria-label="O que aconteceu" aria-invalid={!!errors.body} placeholder="O que aconteceu nesta interação?" />
      <div className="flex items-center justify-between gap-2">
        <OptionSelect name="type" label="Tipo de interação" className="w-40" items={options(MANUAL_ACTIVITIES)} />
        <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Registrar</Button>
      </div>
    </form>
  );
}

export function AppointmentDialog({ clientId, leadId, people, ownerId }: Ids & { people: Person[]; ownerId: string | null }) {
  const [open, setOpen] = useState(false);
  const { pending, errors, onSubmit, clearErrors } = useActionForm((v) => createAppointment(clientId, leadId, v), () => {
    toast.success("Agendamento criado");
    setOpen(false);
  });
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><CalendarPlus /> Agendar</Button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); clearErrors(); }}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <DialogHeader><DialogTitle>Novo agendamento</DialogTitle><DialogDescription>Horário de Brasília.</DialogDescription></DialogHeader>
            <FormField id="appt-title" label="Título" errors={errors.title}><Input id="appt-title" name="title" placeholder="Avaliação, reunião…" autoFocus /></FormField>
            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <FormField id="appt-start" label="Data e hora" errors={errors.starts_at}><Input id="appt-start" name="starts_at" type="datetime-local" /></FormField>
              <FormField id="appt-duration" label="Minutos" errors={errors.duration_minutes}><Input id="appt-duration" name="duration_minutes" type="number" min={5} step={5} defaultValue={30} /></FormField>
            </div>
            <FormField id="appt-location" label="Local ou link" errors={errors.location}><Input id="appt-location" name="location" /></FormField>
            <FormField id="appt-owner" label="Responsável" errors={errors.owner_id}><OptionSelect id="appt-owner" name="owner_id" items={ownerOptions(people)} defaultValue={ownerId ?? "none"} /></FormField>
            <DialogFooter><Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Agendar</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AppointmentStatusSelect({ clientId, id, status }: { clientId: string; id: string; status: AppointmentStatus }) {
  const { pending, run } = useAction();
  return <OptionSelect label="Situação do agendamento" className="w-40" disabled={pending} value={status} items={options(APPOINTMENT_LABELS)} onChange={(v) => v !== status && run(() => setAppointmentStatus(clientId, id, v), "Agendamento atualizado")} />;
}

export function ProposalDialog({ clientId, leadId }: Ids) {
  const [open, setOpen] = useState(false);
  const { pending, errors, onSubmit, clearErrors } = useActionForm((v) => createProposal(clientId, leadId, v), () => {
    toast.success("Proposta criada");
    setOpen(false);
  });
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><FilePlus2 /> Nova proposta</Button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); clearErrors(); }}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <DialogHeader><DialogTitle>Nova proposta</DialogTitle><DialogDescription>O sistema registra a proposta; o envio continua sendo feito por você.</DialogDescription></DialogHeader>
            <FormField id="prop-title" label="Título" errors={errors.title}><Input id="prop-title" name="title" placeholder="Gestão de tráfego" autoFocus /></FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="prop-amount" label="Valor (R$)" errors={errors.amount_cents}><Input id="prop-amount" name="amount_cents" inputMode="decimal" placeholder="1.500,00" /></FormField>
              <FormField id="prop-billing" label="Cobrança" errors={errors.billing}><OptionSelect id="prop-billing" name="billing" items={[{ value: "monthly", label: "Mensal" }, { value: "one_time", label: "Única" }]} /></FormField>
              <FormField id="prop-status" label="Situação" errors={errors.status}><OptionSelect id="prop-status" name="status" items={options(PROPOSAL_LABELS)} /></FormField>
              <FormField id="prop-valid" label="Válida até" errors={errors.valid_until}><Input id="prop-valid" name="valid_until" type="date" /></FormField>
            </div>
            <FormField id="prop-url" label="Link do documento" errors={errors.url}><Input id="prop-url" name="url" type="url" placeholder="https://" /></FormField>
            <DialogFooter><Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Criar proposta</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ProposalStatusSelect({ clientId, id, status }: { clientId: string; id: string; status: ProposalStatus }) {
  const { pending, run } = useAction();
  return <OptionSelect label="Situação da proposta" className="w-32" disabled={pending} value={status} items={options(PROPOSAL_LABELS)} onChange={(v) => v !== status && run(() => setProposalStatus(clientId, id, v), "Proposta atualizada")} />;
}

export function ConvertButton({ clientId, leadId, name }: Ids & { name: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { pending, onSubmit } = useActionForm(() => convertLead(clientId, leadId), (data) => {
    toast.success("Cliente criado com funil próprio");
    router.push(`/c/${data.slug}/pipeline`);
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}><Handshake /> Converter em cliente</Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <form onSubmit={onSubmit} className="contents">
            <AlertDialogHeader>
              <AlertDialogTitle>Converter {name} em cliente?</AlertDialogTitle>
              <AlertDialogDescription>A oportunidade é marcada como conquistada e um novo cliente é criado, com funil próprio e separado.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancelar</AlertDialogCancel>
              <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Converter</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function DeleteLeadButton({ clientId, leadId, name, backTo }: Ids & { name: string; backTo: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { pending, run } = useAction();
  return (
    <>
      <Button variant="destructive" size="icon" aria-label="Excluir cadastro" onClick={() => setOpen(true)}><Trash2 /></Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {name}?</AlertDialogTitle>
            <AlertDialogDescription>Apaga o cadastro, o histórico, os agendamentos e as propostas. Não pode ser desfeito. A resposta original do formulário continua em Respostas.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending} onClick={() => run(() => deleteLead(clientId, leadId), "Cadastro excluído", () => router.replace(backTo))}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

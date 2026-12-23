"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import type { ClientKind } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FormField, OptionSelect, useActionForm } from "@/modules/core/components/form-kit";
import { createLead, updateLead } from "../actions";
import type { LeadDetail, Person } from "../data";
import { formatPhone, SOURCE_LABELS, vocabulary } from "../model";

export const ownerOptions = (people: Person[]) => [{ value: "none", label: "Sem responsável" }, ...people.map((p) => ({ value: p.user_id, label: p.full_name }))];

export function LeadDialog({ client, people, lead }: { client: { id: string; slug: string; kind: ClientKind }; people: Person[]; lead?: LeadDetail["lead"] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const words = vocabulary(client.kind);
  const { pending, errors, onSubmit, clearErrors } = useActionForm<{ id: string } | undefined>(
    (values) => (lead ? updateLead(client.id, lead.id, values) : createLead(client.id, values)),
    (data) => {
      toast.success("Cadastro salvo");
      setOpen(false);
      if (data) router.push(`/c/${client.slug}/leads/${data.id}`);
    },
  );
  // "Formulário" é atribuído pelo sistema: só aparece se o lead já veio de um.
  const sources = Object.entries(SOURCE_LABELS)
    .filter(([value]) => value !== "form" || lead?.source === "form")
    .map(([value, label]) => ({ value, label }));

  return (
    <>
      <Button variant={lead ? "outline" : "default"} onClick={() => setOpen(true)}>
        {lead ? <Pencil /> : <Plus />} {lead ? "Editar" : words.nova}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); clearErrors(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <form onSubmit={onSubmit} className="space-y-5" noValidate>
            <DialogHeader>
              <DialogTitle>{lead ? "Editar cadastro" : words.nova}</DialogTitle>
              <DialogDescription>{lead ? "As mudanças ficam registradas na auditoria." : "Entra na primeira etapa do funil."}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="lead-name" label="Nome do contato" errors={errors.name}>
                <Input id="lead-name" name="name" defaultValue={lead?.name} autoFocus />
              </FormField>
              <FormField id="lead-company" label={words.company} errors={errors.company}>
                <Input id="lead-company" name="company" defaultValue={lead?.company ?? ""} />
              </FormField>
              <FormField id="lead-phone" label="WhatsApp / telefone" errors={errors.phone}>
                <Input id="lead-phone" name="phone" inputMode="tel" placeholder="(11) 90000-0000" defaultValue={lead?.phone ? formatPhone(lead.phone) : ""} />
              </FormField>
              <FormField id="lead-email" label="E-mail" errors={errors.email}>
                <Input id="lead-email" name="email" type="email" defaultValue={lead?.email ?? ""} />
              </FormField>
              <FormField id="lead-city" label="Cidade" errors={errors.city}>
                <Input id="lead-city" name="city" defaultValue={lead?.city ?? ""} />
              </FormField>
              <FormField id="lead-value" label="Valor estimado (R$)" errors={errors.value_cents}>
                <Input id="lead-value" name="value_cents" inputMode="decimal" placeholder="1.500,00" defaultValue={lead?.value_cents != null ? (lead.value_cents / 100).toFixed(2).replace(".", ",") : ""} />
              </FormField>
              <FormField id="lead-source" label="Origem" errors={errors.source}>
                <OptionSelect id="lead-source" name="source" items={sources} defaultValue={lead?.source ?? (client.kind === "agency" ? "prospecting" : "manual")} />
              </FormField>
              <FormField id="lead-owner" label="Responsável" errors={errors.owner_id}>
                <OptionSelect id="lead-owner" name="owner_id" items={ownerOptions(people)} defaultValue={lead?.owner_id ?? "none"} />
              </FormField>
              <FormField id="lead-campaign" label="Campanha de origem" errors={errors.campaign} className="sm:col-span-2">
                <Input id="lead-campaign" name="campaign" defaultValue={lead?.campaign ?? ""} />
              </FormField>
              <FormField id="lead-notes" label="Observações" errors={errors.notes} className="sm:col-span-2">
                <Textarea id="lead-notes" name="notes" rows={4} defaultValue={lead?.notes ?? ""} />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Salvar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

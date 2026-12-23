"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { slugify } from "@/lib/slug";
import type { Database } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { createClientRecord, updateClientRecord } from "../actions";
import { CLIENT_STATUS_LABELS } from "../labels";
import { FormField, OptionSelect, useActionForm } from "./form-kit";

type ClientRow = Database["public"]["Tables"]["clients"]["Row"];
const STATUS = Object.entries(CLIENT_STATUS_LABELS).map(([value, label]) => ({ value, label }));

export function ClientDialog({ client }: { client?: ClientRow }) {
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState(client?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(false);
  const router = useRouter();
  const { pending, errors, onSubmit, clearErrors } = useActionForm<{ slug: string } | undefined>(
    (values) => (client ? updateClientRecord(client.id, { ...values, slug: client.slug }) : createClientRecord(values)),
    (data) => {
      toast.success(client ? "Cliente salvo" : "Cliente cadastrado");
      setOpen(false);
      if (data) router.push(`/c/${data.slug}/pipeline`);
    },
  );

  return (
    <>
      {client ? (
        <Button variant="ghost" size="icon-sm" aria-label={`Editar ${client.name}`} onClick={() => setOpen(true)}>
          <Pencil />
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <Plus /> Novo cliente
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          clearErrors();
          if (next && !client) {
            setSlug("");
            setSlugEdited(false);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <form onSubmit={onSubmit} className="space-y-5" noValidate>
            <DialogHeader>
              <DialogTitle>{client ? "Editar cliente" : "Novo cliente"}</DialogTitle>
              <DialogDescription>Cada cliente tem funil, leads e relatórios próprios, invisíveis para os demais.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="client-name" label="Nome" errors={errors.name} className="sm:col-span-2">
                <Input
                  id="client-name"
                  name="name"
                  defaultValue={client?.name}
                  autoFocus
                  onChange={(e) => !client && !slugEdited && setSlug(slugify(e.target.value))}
                />
              </FormField>
              {client ? null : (
                <FormField id="client-slug" label="Endereço no painel" errors={errors.slug} hint="Não muda depois de criado." className="sm:col-span-2">
                  <Input
                    id="client-slug"
                    name="slug"
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setSlugEdited(true);
                    }}
                  />
                </FormField>
              )}
              <FormField id="client-segment" label="Segmento" errors={errors.segment}>
                <Input id="client-segment" name="segment" placeholder="Odontologia" defaultValue={client?.segment ?? ""} />
              </FormField>
              <FormField id="client-city" label="Cidade" errors={errors.city}>
                <Input id="client-city" name="city" defaultValue={client?.city ?? ""} />
              </FormField>
              <FormField id="client-contact" label="Contato" errors={errors.contact_name}>
                <Input id="client-contact" name="contact_name" defaultValue={client?.contact_name ?? ""} />
              </FormField>
              <FormField id="client-phone" label="Telefone" errors={errors.contact_phone}>
                <Input id="client-phone" name="contact_phone" inputMode="tel" defaultValue={client?.contact_phone ?? ""} />
              </FormField>
              <FormField id="client-email" label="E-mail" errors={errors.contact_email} className={client?.kind === "client" ? undefined : "sm:col-span-2"}>
                <Input id="client-email" name="contact_email" type="email" defaultValue={client?.contact_email ?? ""} />
              </FormField>
              {client?.kind === "client" ? (
                <FormField id="client-status" label="Situação" errors={errors.status}>
                  <OptionSelect id="client-status" name="status" items={STATUS} defaultValue={client.status} />
                </FormField>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : null} {client ? "Salvar" : "Cadastrar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

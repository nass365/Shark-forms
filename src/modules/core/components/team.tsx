"use client";

import { useState } from "react";
import { Check, Copy, Plus, UserMinus } from "lucide-react";
import { toast } from "sonner";
import type { MemberRole } from "@/types/database";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { addMember, removeMember, retryIntake } from "../actions";
import { ROLE_HINTS, ROLE_LABELS } from "../labels";
import { FormField, OptionSelect, useAction, useActionForm, type Option } from "./form-kit";

const NO_CLIENT = { value: "", label: "Escolha o cliente" };

export function AddMemberDialog({ clients, agencyClientId, isOwner }: { clients: Option[]; agencyClientId: string | undefined; isOwner: boolean }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<MemberRole>("sdr");
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const roles = (Object.keys(ROLE_LABELS) as MemberRole[]).filter((r) => isOwner || (r !== "owner" && r !== "admin"));
  const agencyLevel = role === "owner" || role === "admin";

  const { pending, errors, onSubmit, clearErrors } = useActionForm(addMember, (data, form) => {
    if (data.temporaryPassword) {
      setCreated({ email: String(new FormData(form).get("email")).trim(), password: data.temporaryPassword });
    } else {
      toast.success("Acesso concedido. A pessoa entra com a senha que já usa.");
      setOpen(false);
    }
  });

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> Adicionar pessoa
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          clearErrors();
          if (!next) {
            setCreated(null);
            setCopied(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {created ? (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Acesso criado</DialogTitle>
                <DialogDescription>
                  Esta senha provisória aparece só agora. Entregue à pessoa e peça para trocá-la em Configurações no primeiro acesso.
                </DialogDescription>
              </DialogHeader>
              <dl className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
                <div><dt className="text-xs text-muted-foreground">E-mail</dt><dd className="break-all font-medium">{created.email}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Senha provisória</dt><dd className="font-mono break-all">{created.password}</dd></div>
              </dl>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={async () => {
                    await navigator.clipboard.writeText(created.password);
                    setCopied(true);
                  }}
                >
                  {copied ? <Check /> : <Copy />} {copied ? "Copiada" : "Copiar senha"}
                </Button>
                <Button onClick={() => setOpen(false)}>Concluir</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-5" noValidate>
              <DialogHeader>
                <DialogTitle>Adicionar pessoa</DialogTitle>
                <DialogDescription>Escolha o que ela pode fazer e em qual cliente.</DialogDescription>
              </DialogHeader>
              <FormField id="member-name" label="Nome" errors={errors.fullName}>
                <Input id="member-name" name="fullName" autoComplete="off" />
              </FormField>
              <FormField id="member-email" label="E-mail" errors={errors.email}>
                <Input id="member-email" name="email" type="email" autoComplete="off" />
              </FormField>
              <FormField id="member-role" label="Papel" errors={errors.role} hint={ROLE_HINTS[role]}>
                <OptionSelect id="member-role" name="role" value={role} onChange={(v) => setRole(v as MemberRole)} items={roles.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
              </FormField>
              {agencyLevel ? null : (
                <FormField id="member-client" label="Cliente" errors={errors.clientId}>
                  {/* Sem pré-seleção: escolher o cliente errado daria acesso a dados alheios. */}
                  <OptionSelect
                    key={role}
                    id="member-client"
                    name="clientId"
                    items={[NO_CLIENT, ...clients.filter((c) => role !== "client_viewer" || c.value !== agencyClientId)]}
                  />
                </FormField>
              )}
              <DialogFooter>
                <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Adicionar</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RemoveMemberButton({ userId, clientId, name, place }: { userId: string; clientId: string | null; name: string; place: string }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label={`Remover acesso de ${name}`} onClick={() => setOpen(true)}>
        <UserMinus />
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover o acesso de {name}?</AlertDialogTitle>
            <AlertDialogDescription>A pessoa deixa de acessar {place} imediatamente. O histórico que ela registrou é mantido.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending} onClick={() => run(() => removeMember(userId, clientId), "Acesso removido", () => setOpen(false))}>
              Remover
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function RetryIntakeButton() {
  const { pending, run } = useAction();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => run(retryIntake, "Nova tentativa concluída")}>
      {pending ? <Spinner /> : null} Tentar de novo
    </Button>
  );
}

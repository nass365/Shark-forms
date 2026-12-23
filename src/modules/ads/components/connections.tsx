"use client";

import { useState } from "react";
import { Plug, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { OptionSelect, useAction, type Option } from "@/modules/core/components/form-kit";
import { assignAdAccount, disconnectMeta, refreshAdAccounts, startMetaConnection } from "../actions";

export function ConnectMetaButton({ label, variant, write = false }: { label: string; variant?: "outline"; write?: boolean }) {
  const [pending, setPending] = useState(false);
  async function connect() {
    setPending(true);
    const result = await startMetaConnection(write);
    if (result.ok) {
      // Continua ocupado até sair da página.
      window.location.assign(result.data.url);
      return;
    }
    toast.error(result.error);
    setPending(false);
  }
  return <Button variant={variant} disabled={pending} onClick={connect}>{pending ? <Spinner /> : <Plug />} {label}</Button>;
}

export function RefreshAccountsButton({ connectionId }: { connectionId: string }) {
  const { pending, run } = useAction();
  return <Button variant="outline" disabled={pending} onClick={() => run(() => refreshAdAccounts(connectionId), "Lista de contas atualizada")}>{pending ? <Spinner /> : <RefreshCw />} Atualizar contas</Button>;
}

export function DisconnectButton({ connectionId, name }: { connectionId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  async function disconnect() {
    const result = await disconnectMeta(connectionId);
    if (result.ok && !result.data.revoked) toast.warning("Apagado daqui, mas a Meta não confirmou. Remova o app também em Facebook → Configurações → Integrações comerciais.");
    return result;
  }
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}><Unplug /> Desconectar</Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desconectar {name}?</AlertDialogTitle>
            <AlertDialogDescription>A autorização é retirada, e as contas de anúncios desta conexão somem do painel de todos os clientes. Para voltar, será preciso conectar e atribuir as contas de novo. Nada muda nas campanhas.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending} onClick={() => run(disconnect, "Conta desconectada", () => setOpen(false))}>Desconectar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const NONE = "none";
export function AssignAccountSelect({ accountId, accountName, clientId, clients }: { accountId: string; accountName: string; clientId: string | null; clients: Option[] }) {
  const { pending, run } = useAction();
  return (
    <OptionSelect
      label={`Cliente da conta ${accountName}`}
      className="w-full min-w-44"
      disabled={pending}
      value={clientId ?? NONE}
      items={[{ value: NONE, label: "Nenhum cliente" }, ...clients]}
      onChange={(value) => {
        if (value === (clientId ?? NONE)) return;
        const next = value === NONE ? null : value;
        void run(() => assignAdAccount(accountId, next), next ? "Conta atribuída" : "Conta sem cliente");
      }}
    />
  );
}

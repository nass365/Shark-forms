import { Suspense } from "react";
import type { Metadata } from "next";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAgency } from "@/lib/auth";
import { formatDateOnly } from "@/lib/format";
import { AssignAccountSelect, ConnectMetaButton, DisconnectButton, RefreshAccountsButton } from "@/modules/ads/components/connections";
import { missingMetaEnv, writesEnabled } from "@/modules/ads/config";
import { CONNECT_ERRORS } from "@/modules/ads/messages";
import { accountStatusLabel } from "@/modules/ads/model";
import { StopButton } from "@/modules/optimizer/components/controls";

export const metadata: Metadata = { title: "Integrações" };
const WARN_MS = 10 * 24 * 60 * 60 * 1000;
type Search = Promise<Record<string, string | string[] | undefined>>;

export default function IntegrationsPage({ searchParams }: { searchParams: Search }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Integrações" description="Contas de anúncios da Meta. A conexão é só de leitura, a menos que você escolha dar permissão de edição." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
        <Integrations searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Integrations({ searchParams }: { searchParams: Search }) {
  const { supabase, access } = await requireAgency();
  const { erro, conectado } = await searchParams;
  const missing = missingMetaEnv();
  const canEdit = writesEnabled();
  const [connections, accounts, global] = await Promise.all([
    supabase.from("meta_connections").select("*").order("created_at"),
    supabase.from("ad_accounts").select("*").order("name"),
    supabase.from("optimizer_global").select("stopped_at").maybeSingle(),
  ]);
  if (connections.error) throw connections.error;
  if (accounts.error) throw accounts.error;
  if (global.error) throw global.error;
  const stopped = !!global.data?.stopped_at;
  const clients = access.filter((c) => c.status !== "archived").map((c) => ({ value: c.clientId, label: c.kind === "agency" ? `${c.name} (agência)` : c.name }));
  const problem = typeof erro === "string" ? (Object.hasOwn(CONNECT_ERRORS, erro) ? CONNECT_ERRORS[erro] : CONNECT_ERRORS.failed) : null;
  const now = new Date().getTime();

  return (
    <div className="space-y-6">
      {problem ? <Notice tone="error">{problem}</Notice> : conectado ? <Notice tone="ok">Meta conectada. Agora escolha a qual cliente pertence cada conta de anúncios.</Notice> : null}

      {missing.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Falta configurar o app da Meta</CardTitle>
            <CardDescription>Cadastre estas variáveis na hospedagem e publique de novo. O passo a passo está em docs/nass-os/meta-ads.md.</CardDescription>
          </CardHeader>
          <CardContent><ul className="space-y-1 font-mono text-sm">{missing.map((name) => <li key={name}>{name}</li>)}</ul></CardContent>
        </Card>
      ) : connections.data.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Conectar a Meta</CardTitle>
            <CardDescription>Você entra no site da própria Meta e autoriza a leitura dos anúncios. Nenhuma senha passa por aqui: não peça a senha do cliente. Se a conta é dele, peça que ele dê acesso à agência no Gerenciador de Negócios.</CardDescription>
          </CardHeader>
          <CardContent><ConnectMetaButton label="Conectar com a Meta" /></CardContent>
        </Card>
      ) : null}

      {connections.data.map((c) => {
        const own = accounts.data.filter((a) => a.connection_id === c.id);
        const left = c.expires_at ? new Date(c.expires_at).getTime() - now : Infinity;
        const expired = c.status === "expired" || left <= 0;
        return (
          <Card key={c.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">{c.name} <Badge variant={expired ? "destructive" : "default"}>{expired ? "Reconectar" : "Conectada"}</Badge> <Badge variant="outline">{c.can_write ? "Leitura e edição" : "Só leitura"}</Badge></CardTitle>
              <CardDescription>
                {expired ? "A autorização venceu ou foi retirada. Conecte de novo: os clientes atribuídos são mantidos." : c.expires_at ? `Autorização válida até ${formatDateOnly(c.expires_at)}.${left < WARN_MS ? " Está perto de vencer: renove agora." : ""}` : "Autorização sem data de vencimento."}
              </CardDescription>
              <CardAction className="flex flex-wrap justify-end gap-2">
                {missing.length === 0 ? <>{expired ? null : <RefreshAccountsButton connectionId={c.id} />}<ConnectMetaButton label={expired ? "Conectar de novo" : "Renovar"} variant={expired ? undefined : "outline"} write={c.can_write && canEdit} /></> : null}
                <DisconnectButton connectionId={c.id} name={c.name} />
              </CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader><TableRow><TableHead className="pl-6">Conta de anúncios</TableHead><TableHead>Situação</TableHead><TableHead>Moeda</TableHead><TableHead className="pr-6">Cliente</TableHead></TableRow></TableHeader>
                <TableBody>
                  {own.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="pl-6"><span className="block font-medium">{a.name}</span><span className="block text-xs text-muted-foreground tabular-nums">{a.meta_account_id}</span></TableCell>
                      <TableCell>{a.available ? accountStatusLabel(a.account_status) : "Sem acesso na Meta"}</TableCell>
                      <TableCell>{a.currency}</TableCell>
                      <TableCell className="pr-6"><AssignAccountSelect accountId={a.id} accountName={a.name} clientId={a.client_id} clients={clients} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}
      {connections.data.length ? (
        <Card className={stopped ? "border-destructive/60" : undefined}>
          <CardHeader>
            <CardTitle>{stopped ? "Parada de emergência geral ligada" : "Otimização de campanhas"}</CardTitle>
            <CardDescription>
              {stopped ? "Nada é alterado na Meta, em nenhum cliente." : canEdit ? "Com permissão de edição, o sistema pode pausar anúncios e conjuntos e mudar orçamentos diários, sempre dentro das regras de cada cliente. Ele não cria nem exclui nada." : "A execução está desligada: o sistema só recomenda. Para ligar, cadastre META_WRITE_ENABLED na hospedagem."}
            </CardDescription>
            <CardAction><StopButton clientId={null} stopped={stopped} /></CardAction>
          </CardHeader>
          {canEdit && missing.length === 0 && connections.data.some((c) => !c.can_write) ? <CardContent><ConnectMetaButton label="Conectar com permissão de edição" variant="outline" write /></CardContent> : null}
        </Card>
      ) : null}
      {connections.data.length && missing.length === 0 ? <div><ConnectMetaButton label="Conectar outra conta da Meta" variant="outline" /></div> : null}
    </div>
  );
}

function Notice({ tone, children }: { tone: "ok" | "error"; children: string }) {
  const Icon = tone === "ok" ? CircleCheck : TriangleAlert;
  return <p role={tone === "ok" ? "status" : "alert"} className="flex items-start gap-2 rounded-xl border p-4 text-sm"><Icon className={`mt-0.5 size-4 shrink-0 ${tone === "ok" ? "text-success" : "text-destructive"}`} /> {children}</p>;
}

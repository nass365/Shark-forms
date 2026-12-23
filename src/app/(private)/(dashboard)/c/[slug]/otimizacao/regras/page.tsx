import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly } from "@/lib/format";
import { getAdsView } from "@/modules/ads/data";
import { MetaError } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { currencyUnit, moneyFormatter, statusLabel } from "@/modules/ads/model";
import { CampaignRuleForm, SettingsForm } from "@/modules/optimizer/components/rules-forms";
import { getOptimizer } from "@/modules/optimizer/data";

export const metadata: Metadata = { title: "Regras de otimização" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function RulesPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Rules {...props} />
    </Suspense>
  );
}

async function Rules({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  if (!session.can("ads.rules")) notFound();
  const { conta } = await searchParams;
  const { account, settings } = await getOptimizer(session, typeof conta === "string" ? conta : undefined);
  if (!account) notFound();
  const { slug, clientId } = session.client;
  const [validations, rules, campaigns] = await Promise.all([
    session.supabase.rpc("optimizer_validations", { p_client: clientId }),
    session.supabase.from("optimizer_campaign_rules").select("*").eq("client_id", clientId),
    getAdsView(account, { period: "30d" }).then((v) => v.rows, (e: unknown) => {
      if (e instanceof MetaError) return META_ERROR_TEXT[e.kind];
      throw e;
    }),
  ]);
  if (validations.error) throw validations.error;
  if (rules.error) throw rules.error;
  const money = moneyFormatter(account.currency);
  const typed = (minor: number | null | undefined) => (minor ? String(minor / currencyUnit(account.currency)).replace(".", ",") : "");

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={`/c/${slug}/otimizacao?conta=${account.id}`} />}><ArrowLeft /> Voltar</Button>
      <Card>
        <CardHeader>
          <CardTitle>Regras do cliente</CardTitle>
          <CardDescription>Valem para todas as campanhas e são conferidas de novo no momento de cada alteração.</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingsForm
            key={settings.mode} clientId={clientId} settings={settings} currency={account.currency} accountMax={typed(settings.max_account_daily)}
            validations={validations.data.map((v) => ({ kind: v.kind, decided: v.decided, executed: v.executed, ok: v.ok, first: v.first_at ? formatDateOnly(v.first_at) : null }))}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Regras por campanha</CardTitle>
          <CardDescription>Sem orçamento máximo, o sistema nunca propõe aumentar. “Permitir autonomia” só tem efeito com o modo Autonomia limitada ligado.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {typeof campaigns === "string" ? <p role="alert" className="px-6 text-sm text-destructive">{campaigns}</p> : campaigns.length === 0 ? <p className="px-6 text-sm text-muted-foreground">Nenhuma campanha nesta conta.</p> : (
            <ul className="divide-y">
              {campaigns.map((c) => {
                const rule = rules.data.find((r) => r.campaign_id === c.id);
                const budget = c.budget ? `${money(c.budget.amount)} ${c.budget.period === "daily" ? "por dia" : "no total"}` : "Orçamento nos conjuntos";
                return <CampaignRuleForm key={`${c.id}-${rule?.updated_at}`} clientId={clientId} accountId={account.id} campaign={{ id: c.id, name: c.name, status: statusLabel(c.status), budget, blocked: rule?.blocked ?? false, autonomy: rule?.autonomy ?? false, min: typed(rule?.min_daily), max: typed(rule?.max_daily) }} />;
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency } from "@/lib/auth";
import { SettingsForm } from "@/modules/prospecting/components/controls";
import { UFS } from "@/modules/prospecting/model";

export const metadata: Metadata = { title: "Regras de prospecção" };

export default function ProspectingRulesPage() {
  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/prospecting" />}><ArrowLeft /> Voltar</Button>
      <PageHeader title="Regras de prospecção" description="Conferidas pelo banco a cada pesquisa, mensagem e reunião." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Rules /></Suspense>
    </div>
  );
}

async function Rules() {
  const { supabase } = await requireAgency();
  const [settings, team] = await Promise.all([supabase.from("prospecting_settings").select("*").single(), supabase.rpc("list_team")]);
  if (settings.error ?? team.error) throw settings.error ?? team.error;
  const people = team.data!.filter((m) => m.client_id === null).map((m) => ({ value: m.user_id, label: m.full_name ?? m.email }));
  return <Card><CardContent><SettingsForm settings={settings.data!} people={people} ufs={UFS} /></CardContent></Card>;
}

import { Suspense } from "react";
import type { Metadata } from "next";
import { CheckCircle2, XCircle } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireMember } from "@/lib/auth";
import { getConfiguredSiteUrl, getPublicSupabaseEnv } from "@/lib/env";
import { getSecretKey } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Configurações" };

export default function SettingsPage() {
  return (
    <div className="space-y-8">
      <PageHeader title="Configurações" description="Conta de acesso e estado da integração." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
        <SettingsContent />
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  const { user, supabase, isAgency } = await requireMember();

  const env = getPublicSupabaseEnv();
  const hasSecret = getSecretKey() !== null;
  const { error: dbError } = await supabase.from("forms").select("id", { count: "exact", head: true });

  const checks = [
    { label: "URL e chave pública do Supabase", ok: env !== null, detail: env?.url },
    { label: "Chave secreta (somente servidor)", ok: hasSecret, detail: hasSecret ? "Configurada" : "Necessária para receber respostas" },
    { label: "Acesso ao banco com RLS", ok: !dbError, detail: dbError ? dbError.message : "Tabelas acessíveis" },
    {
      label: "URL pública do site",
      ok: true,
      detail: getConfiguredSiteUrl() ?? "Não definida: os links usam o endereço atual do navegador",
    },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Conta</CardTitle>
          <CardDescription>Seus dados de acesso.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div>
            <p className="text-xs text-muted-foreground">E-mail</p>
            <p className="text-sm font-medium">{user.email}</p>
          </div>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      {isAgency ? (<Card>
        <CardHeader>
          <CardTitle>Integração</CardTitle>
          <CardDescription>Verificação feita agora, no servidor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-4">
            {checks.map((c) => (
              <li key={c.label} className="flex gap-3">
                {c.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium">{c.label}</p>
                  {c.detail ? <p className="truncate text-xs text-muted-foreground">{c.detail}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>) : null}
    </div>
  );
}

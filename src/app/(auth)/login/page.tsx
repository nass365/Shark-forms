import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  if (!isSupabaseConfigured()) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Configuração pendente</CardTitle>
          <CardDescription>O Supabase ainda não foi conectado.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Crie o arquivo <code className="rounded bg-muted px-1 py-0.5 text-foreground">.env.local</code> a partir de{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-foreground">.env.example</code> e reinicie o servidor.
          </p>
          <p>As instruções completas estão no README.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entrar</CardTitle>
        <CardDescription>Acesso restrito à equipe e aos clientes da agência.</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense>
          <LoginForm />
        </Suspense>
      </CardContent>
    </Card>
  );
}

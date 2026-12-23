import type { Metadata } from "next";
import { signOut } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Acesso negado" };

export default function UnauthorizedPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Acesso negado</CardTitle>
        <CardDescription>Esta conta está autenticada, mas ainda não tem acesso a nenhum cliente. Peça a um administrador da agência.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={signOut}>
          <Button type="submit" variant="outline" className="w-full">
            Sair e entrar com outra conta
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

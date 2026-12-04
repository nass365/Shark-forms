"use client";

import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { changePassword } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

const schema = z
  .object({
    password: z.string().min(10, "Use ao menos 10 caracteres"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "As senhas não conferem", path: ["confirm"] });

type Values = z.infer<typeof schema>;

export function ChangePasswordForm() {
  const [pending, startTransition] = useTransition();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await changePassword(values);
      if (!result.ok) {
        toast.error(result.error ?? "Não foi possível alterar a senha");
        return;
      }
      toast.success("Senha alterada");
      form.reset();
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FieldGroup className="gap-4">
        <Field data-invalid={!!errors.password}>
          <FieldLabel htmlFor="new-password">Nova senha</FieldLabel>
          <Input id="new-password" type="password" autoComplete="new-password" {...form.register("password")} />
          <FieldError errors={[errors.password]} />
        </Field>
        <Field data-invalid={!!errors.confirm}>
          <FieldLabel htmlFor="confirm-password">Confirmar senha</FieldLabel>
          <Input id="confirm-password" type="password" autoComplete="new-password" {...form.register("confirm")} />
          <FieldError errors={[errors.confirm]} />
        </Field>
      </FieldGroup>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? <Spinner /> : null} Alterar senha
      </Button>
    </form>
  );
}

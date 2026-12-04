"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createForm } from "@/actions/forms";
import { createFormSchema, type CreateFormInput } from "@/lib/validation/forms";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";

export function CreateFormButton({ label = "Novo formulário" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const form = useForm<CreateFormInput>({
    resolver: zodResolver(createFormSchema),
    defaultValues: { title: "", description: "" },
  });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await createForm(values);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Formulário criado");
      setOpen(false);
      form.reset();
      router.push(`/forms/${result.data.id}/edit`);
    }),
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <Plus /> {label}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-6" noValidate>
          <DialogHeader>
            <DialogTitle>Novo formulário</DialogTitle>
            <DialogDescription>Comece em branco. As perguntas serão adicionadas no editor.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={!!form.formState.errors.title}>
              <FieldLabel htmlFor="create-title">Título</FieldLabel>
              <Input id="create-title" autoFocus placeholder="Ex.: Pesquisa de satisfação" {...form.register("title")} />
              <FieldError errors={[form.formState.errors.title]} />
            </Field>
            <Field data-invalid={!!form.formState.errors.description}>
              <FieldLabel htmlFor="create-description">Descrição</FieldLabel>
              <Textarea id="create-description" rows={3} {...form.register("description")} />
              <FieldDescription>Opcional. Aparece para você no painel.</FieldDescription>
              <FieldError errors={[form.formState.errors.description]} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null} Criar formulário
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

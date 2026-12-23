"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type FieldErrors = Record<string, string[] | undefined>;

/** Envia um <form> para uma Server Action e cuida de erros por campo e do estado de envio. */
export function useActionForm<T>(action: (values: Record<string, string>) => Promise<ActionResult<T>>, onSuccess: (data: T, form: HTMLFormElement) => void) {
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<FieldErrors>({});

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values: Record<string, string> = {};
    for (const [key, value] of new FormData(form)) if (typeof value === "string") values[key] = value;
    startTransition(async () => {
      const result = await action(values);
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        toast.error(result.error);
        return;
      }
      setErrors({});
      onSuccess(result.data, form);
    });
  }
  return { pending, errors, onSubmit, clearErrors: () => setErrors({}) };
}

/** Executa uma ação simples (botões e menus) com aviso de sucesso ou erro. */
export function useAction() {
  const [pending, startTransition] = useTransition();
  function run(action: () => Promise<ActionResult<unknown>>, success?: string, onSuccess?: () => void) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (success) toast.success(success);
      onSuccess?.();
    });
  }
  return { pending, run };
}

export function FormField({
  id,
  label,
  errors,
  hint,
  className,
  children,
}: {
  id: string;
  label: string;
  errors?: string[];
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Field data-invalid={!!errors?.length} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      <FieldError errors={errors?.map((message) => ({ message }))} />
    </Field>
  );
}

export type Option = { value: string; label: string };

export function OptionSelect({
  id,
  name,
  items,
  value,
  defaultValue,
  onChange,
  label,
  className,
  disabled,
}: {
  id?: string;
  name?: string;
  items: Option[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Nome acessível quando não há um rótulo visível. */
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Select
      name={name}
      items={items}
      disabled={disabled}
      {...(value !== undefined ? { value } : { defaultValue: defaultValue ?? items[0]?.value })}
      onValueChange={(v) => onChange?.((v as string | null) ?? items[0]?.value ?? "")}
    >
      <SelectTrigger id={id} className={className ?? "w-full"} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

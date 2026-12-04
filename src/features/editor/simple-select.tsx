"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type SelectOption = { value: string; label: string; disabled?: boolean };

/** Select controlado com lista de opções simples. */
export function SimpleSelect({
  value,
  onChange,
  options,
  placeholder = "Selecione",
  ariaLabel,
  className,
}: {
  value: string | null;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <Select items={options} value={value} onValueChange={(v) => v !== null && onChange(String(v))}>
      <SelectTrigger size="sm" className={`w-full min-w-0 ${className ?? ""}`} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

"use client";

import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

/** Textarea sem borda que cresce com o conteúdo (edição inline no canvas). */
export function AutoTextarea({ value, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      className={`block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:opacity-40 ${className ?? ""}`}
      {...props}
    />
  );
}

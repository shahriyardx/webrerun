import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert } from "lucide-react";
import { useForm, type DefaultValues, type FieldError, type FieldValues, type UseFormReturn } from "react-hook-form";
import { z } from "zod";

/**
 * A react-hook-form form checked by a zod schema.
 * A field's error appears when the form is submitted, or when you leave a field you typed in.
 * Once a field shows an error, it updates on every key and goes away as soon as the value is valid.
 * Merely passing through an empty field (for example to press "Sign in with passkey") shows nothing.
 */
export function useZodForm<In extends FieldValues, Out extends FieldValues = In>(
  schema: z.ZodType<Out, In>, defaultValues: DefaultValues<In>,
): UseFormReturn<In, unknown, Out> {
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(schema), mode: "onSubmit", reValidateMode: "onChange", defaultValues });
  const register: typeof form.register = (name, options) => form.register(name, {
    ...options,
    onBlur: (event) => {
      options?.onBlur?.(event);
      if (String(form.getValues(name) ?? "").trim() !== "") void form.trigger(name);
    },
    onChange: (event) => {
      options?.onChange?.(event);
      if (form.getFieldState(name).error) void form.trigger(name);
    },
  });
  return { ...form, register };
}

/** Props that tie an input to the error message under it. */
export function invalid(id: string, error?: FieldError) {
  return { "aria-invalid": error ? true : undefined, "aria-describedby": error ? id + "-error" : undefined } as const;
}

/** The error under a field. Renders nothing while the field is valid. */
export function FieldMessage({ id, error }: { id: string; error?: FieldError }) {
  if (!error?.message) return null;
  return (
    <p id={id + "-error"} role="alert" className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-destructive">
      <CircleAlert className="size-3.5 shrink-0" aria-hidden />{error.message}
    </p>
  );
}

/** Shared rules, so every form words them the same way. */
export const email = z.string().trim().min(1, "Enter an email address.").pipe(z.email("Enter a valid email address."));
export const password = z.string().min(8, "Use at least 8 characters.").refine((value) => new TextEncoder().encode(value).length <= 72, "Use at most 72 characters.");
export const required = (message: string) => z.string().trim().min(1, message);

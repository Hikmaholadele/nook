"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthRequestError, login, register } from "@/lib/auth-client";
import { Logo } from "./logo";
import { PasswordInput } from "./password-input";
import { Button, Input, Label, Spinner } from "./ui";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});
  const [busy, setBusy] = useState(false);
  const isRegister = mode === "register";

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      if (isRegister) await register(String(form.get("name") ?? ""), email, password);
      else await login(email, password);
      router.replace("/app");
    } catch (err) {
      if (err instanceof AuthRequestError) {
        setError(err.message);
        setFieldErrors(err.fieldErrors);
      } else setError("Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  const fieldError = (name: string) =>
    fieldErrors[name]?.[0] ? <p className="mt-1 text-xs text-danger">{fieldErrors[name]?.[0]}</p> : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 flex justify-center">
          <Logo />
        </Link>
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-semibold">{isRegister ? "Create your Nook" : "Welcome back"}</h1>
          <p className="mt-1 text-sm text-muted">
            {isRegister ? "Your notes and cards, on every device, even offline." : "Sign in to pick up where you left off."}
          </p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            {isRegister && (
              <div>
                <Label htmlFor="name">Name</Label>
                <Input id="name" name="name" autoComplete="name" required maxLength={100} />
                {fieldError("name")}
              </div>
            )}
            <div>
              <Label htmlFor="email">Email</Label>
              <Input id="email" name="email" type="email" autoComplete="email" required />
              {fieldError("email")}
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <PasswordInput
                id="password"
                name="password"
                autoComplete={isRegister ? "new-password" : "current-password"}
                required
                minLength={8}
              />
              {isRegister && !fieldErrors.password && <p className="mt-1 text-xs text-muted">At least 8 characters.</p>}
              {fieldError("password")}
            </div>
            {error && (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" className="w-full" disabled={busy}>
              {busy && <Spinner />}
              {isRegister ? "Create account" : "Sign in"}
            </Button>
          </form>
        </div>
        <p className="mt-6 text-center text-sm text-muted">
          {isRegister ? "Already have an account? " : "New to Nook? "}
          <Link href={isRegister ? "/login" : "/register"} className="font-medium text-accent hover:underline">
            {isRegister ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </div>
    </main>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { AuthRequestError, finishSignOut, login, register, unfinishedSignOut } from "@/lib/auth-client";
import { returnPath, signInHref } from "@/lib/links";
import { AuthCard, FormError } from "./auth-card";
import { PasswordInput } from "./password-input";
import { Button, Input, Label, Spinner } from "./ui";

/** The address changes only by navigation, which renders the form again. */
const subscribeToNothing = () => () => {};

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});
  const [busy, setBusy] = useState(false);
  const isRegister = mode === "register";
  // The page to return to is unknown while rendering on the server.
  const returnTo = useSyncExternalStore(subscribeToNothing, () => returnPath(window.location.search), () => "/app");
  const { search } = new URL(signInHref(returnTo), "http://nook.invalid");

  // Signed out while offline: the server still has to be told.
  const [othersSignedIn, setOthersSignedIn] = useState(false);
  useEffect(() => {
    const finish = async () => {
      await finishSignOut();
      setOthersSignedIn(unfinishedSignOut() === "everywhere");
    };
    void finish();
    window.addEventListener("online", finish);
    return () => window.removeEventListener("online", finish);
  }, []);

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
      router.replace(returnTo);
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
    <AuthCard
      title={isRegister ? "Create your Nook" : "Welcome back"}
      intro={isRegister ? "Your notes and cards, on every device, even offline." : "Sign in to pick up where you left off."}
      footer={
        <>
          {isRegister ? "Already have an account? " : "New to Nook? "}
          <Link href={`${isRegister ? "/login" : "/register"}${search}`} className="font-medium text-accent hover:underline">
            {isRegister ? "Sign in" : "Create an account"}
          </Link>
        </>
      }
    >
      <p role="status" className={othersSignedIn ? "mt-4 text-sm text-muted" : undefined}>
        {othersSignedIn && "You are signed out here. Your other devices will be signed out once this one is online."}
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
          {!isRegister && (
            <p className="mt-2 text-right text-sm">
              <Link href="/forgot-password" className="text-accent hover:underline">
                Forgot password?
              </Link>
            </p>
          )}
        </div>
        {error && <FormError>{error}</FormError>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>
          {busy && <Spinner />}
          {isRegister ? "Create account" : "Sign in"}
        </Button>
      </form>
    </AuthCard>
  );
}

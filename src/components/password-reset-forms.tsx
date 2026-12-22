"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { AuthRequestError, requestPasswordReset, resetPassword } from "@/lib/auth-client";
import { AuthCard, FormError } from "./auth-card";
import { PasswordInput } from "./password-input";
import { Button, Input, Label, Spinner } from "./ui";

const linkClass = "font-medium text-accent hover:underline";

const backToSignIn = (
  <Link href="/login" className={linkClass}>
    Back to sign in
  </Link>
);

interface Problem {
  message: string;
  field?: string;
}

function problemFrom(err: unknown, field: string): Problem {
  if (!(err instanceof AuthRequestError)) return { message: "Something went wrong. Please try again." };
  return { message: err.message, field: err.fieldErrors[field]?.[0] };
}

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    setProblem(null);
    try {
      await requestPasswordReset(email);
      setSentTo(email);
    } catch (err) {
      setProblem(problemFrom(err, "email"));
    }
    setBusy(false);
  }

  if (sentTo) {
    return (
      <AuthCard
        title="Check your email"
        intro={
          <span role="status">
            If <strong className="break-words font-medium text-fg">{sentTo}</strong> has a Nook account, a link to choose a new
            password is on its way. It works once and expires in an hour.
          </span>
        }
        footer={backToSignIn}
      >
        <p className="mt-4 text-sm text-muted">
          Nothing after a few minutes? Check your spam folder, or{" "}
          <button type="button" onClick={() => setSentTo(null)} className={linkClass}>
            try again
          </button>
          .
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Forgot your password?"
      intro="Enter your account's email and we will send you a link to choose a new one."
      footer={backToSignIn}
    >
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
          {problem?.field && <p className="mt-1 text-xs text-danger">Enter a valid email address.</p>}
        </div>
        {problem && <FormError>{problem.message}</FormError>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>
          {busy && <Spinner />}
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function ResetPasswordForm() {
  const router = useRouter();
  // Null while rendering on the server, which never sees the fragment.
  const hash = useSyncExternalStore<string | null>(subscribeToHash, () => window.location.hash, () => null);
  const token = hash === null ? null : (new URLSearchParams(hash.slice(1)).get("token") ?? "");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setBusy(true);
    setProblem(null);
    try {
      await resetPassword(token, password);
      router.replace("/app");
    } catch (err) {
      setProblem(problemFrom(err, "password"));
      setBusy(false);
    }
  }

  const newLink = (
    <Link href="/forgot-password" className={linkClass}>
      Request a new link
    </Link>
  );

  if (token === "") {
    return (
      <AuthCard
        title="This link is incomplete"
        intro="Open the link from your email again, or copy all of it into the address bar."
        footer={newLink}
      />
    );
  }

  return (
    <AuthCard
      title="Choose a new password"
      intro="You will be signed in here and signed out on your other devices."
      footer={newLink}
    >
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <Label htmlFor="password">New password</Label>
          <PasswordInput id="password" name="password" autoComplete="new-password" required minLength={8} />
          {problem?.field ? (
            <p className="mt-1 text-xs text-danger">{problem.field}</p>
          ) : (
            <p className="mt-1 text-xs text-muted">At least 8 characters.</p>
          )}
        </div>
        {problem && <FormError>{problem.message}</FormError>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy || token === null}>
          {busy && <Spinner />}
          Save password
        </Button>
      </form>
    </AuthCard>
  );
}

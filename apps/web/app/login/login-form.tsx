"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

type Mode = "sign-in" | "sign-up";

export function LoginForm({
  github = false,
  signup = true,
  initialMode = "sign-in",
}: {
  github?: boolean;
  signup?: boolean;
  initialMode?: Mode;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    setBusy(true);
    setError(null);
    const { error } =
      mode === "sign-up"
        ? await authClient.signUp.email({
            email,
            password,
            name: name || email.split("@")[0] || "User",
          })
        : await authClient.signIn.email({ email, password });
    if (error) {
      setError(error.message ?? "Something went wrong. Try again.");
      setBusy(false);
      return;
    }
    router.push("/traces");
    router.refresh();
  }

  const field =
    "h-9 px-3 rounded-md bg-surface border border-line focus:border-accent outline-none text-[13px] placeholder:text-faint";

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 bg-surface border border-line rounded-lg p-5"
    >
      <h1 className="text-[15px] font-semibold">
        {mode === "sign-in" ? "Sign in" : "Create your account"}
      </h1>
      {github && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const { error } = await authClient.signInSocial("github");
              if (error) {
                setError(error.message);
                setBusy(false);
              }
            }}
            className="h-9 rounded-md border border-line hover:border-faint flex items-center justify-center gap-2 text-[13px] font-medium disabled:opacity-60"
          >
            <svg viewBox="0 0 16 16" className="size-4" aria-hidden fill="currentColor">
              <path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z" />
            </svg>
            Continue with GitHub
          </button>
          <div className="flex items-center gap-3 text-faint text-[11px]">
            <span className="h-px flex-1 bg-line" />
            or with email
            <span className="h-px flex-1 bg-line" />
          </div>
        </>
      )}
      {mode === "sign-up" && (
        <label className="flex flex-col gap-1.5" htmlFor="name">
          <span className="text-muted text-[12px]">Name</span>
          <input
            id="name"
            name="name"
            autoComplete="name"
            className={field}
            placeholder="Ada Lovelace"
          />
        </label>
      )}
      <label className="flex flex-col gap-1.5" htmlFor="email">
        <span className="text-muted text-[12px]">Email</span>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          className={field}
          placeholder="you@company.com"
        />
      </label>
      <label className="flex flex-col gap-1.5" htmlFor="password">
        <span className="text-muted text-[12px]">Password</span>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          className={field}
          placeholder={mode === "sign-up" ? "At least 8 characters" : ""}
        />
      </label>
      {error && (
        <p role="alert" className="text-error text-[12px] bg-error-soft rounded-md px-3 py-2">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="h-9 rounded-md bg-accent text-on-accent font-medium hover:opacity-90 disabled:opacity-60"
      >
        {busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
      </button>
      {signup && (
        <p className="text-muted text-[12px] text-center">
          {mode === "sign-in" ? "New here? " : "Already have an account? "}
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => {
              setMode(mode === "sign-in" ? "sign-up" : "sign-in");
              setError(null);
            }}
          >
            {mode === "sign-in" ? "Create an account" : "Sign in"}
          </button>
        </p>
      )}
    </form>
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { githubEnabled, signupEnabled } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · AgentScope" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  if (await getSession()) redirect("/traces");
  return (
    <div className="flex-1 grid place-items-center px-4 py-12">
      <div className="w-full max-w-[360px] flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2 font-semibold tracking-tight text-[15px]">
            <span className="inline-block size-3.5 rounded-[3px] bg-accent" aria-hidden />
            AgentScope
          </span>
          <p className="text-muted">See every step your AI agents take.</p>
        </div>
        <LoginForm
          github={githubEnabled}
          signup={signupEnabled}
          initialMode={
            signupEnabled && (await searchParams).mode === "signup" ? "sign-up" : "sign-in"
          }
        />
      </div>
    </div>
  );
}

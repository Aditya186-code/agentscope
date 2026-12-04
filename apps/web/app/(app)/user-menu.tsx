"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Avatar + name; signing out is one click away (no hidden menu to learn). */
export function UserMenu({ name, email }: { name: string; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const initial = (name || email).trim().charAt(0).toUpperCase();

  return (
    <div className="flex items-center gap-2 min-w-0 flex-1">
      <span
        className="size-7 rounded-full bg-accent-soft text-accent grid place-items-center text-xs font-semibold shrink-0"
        aria-hidden
      >
        {initial}
      </span>
      <div className="min-w-0 leading-tight">
        <div className="text-xs font-medium truncate" title={email}>
          {name || email}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await authClient.signOut();
            router.push("/login");
            router.refresh();
          }}
          className="text-2xs text-faint hover:text-fg disabled:opacity-50"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

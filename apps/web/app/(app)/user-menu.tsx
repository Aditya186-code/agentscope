"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function UserMenu({ name, email }: { name: string; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const initial = (name || email).trim().charAt(0).toUpperCase();

  return (
    <div className="flex shrink-0 items-center gap-2 ml-2 md:ml-3">
      <span
        className="size-6 rounded-full bg-accent-soft text-accent grid place-items-center text-[11px] font-semibold"
        title={email}
        aria-hidden
      >
        {initial}
      </span>
      <span className="hidden 2xl:inline text-muted max-w-[180px] truncate">{email}</span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await authClient.signOut();
          router.push("/login");
          router.refresh();
        }}
        className="text-muted hover:text-fg px-2 py-1 rounded-md hover:bg-raised disabled:opacity-50 whitespace-nowrap"
      >
        Sign out
      </button>
    </div>
  );
}

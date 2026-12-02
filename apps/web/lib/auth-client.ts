/**
 * Tiny client for the three Better Auth endpoints we use. Replaces
 * `better-auth/react` (~11 KB gzipped) so app pages don't ship it.
 */
type Result = { error: { message: string } | null };

async function post(path: string, body: unknown): Promise<Result & { data?: unknown }> {
  try {
    const res = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    if (res.ok) return { error: null, data: await res.json().catch(() => null) };
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    return { error: { message: data?.message ?? `Request failed (${res.status})` } };
  } catch {
    return { error: { message: "Can't reach the server. Check your connection and try again." } };
  }
}

export const authClient = {
  signIn: { email: (b: { email: string; password: string }) => post("sign-in/email", b) },
  signUp: {
    email: (b: { name: string; email: string; password: string }) => post("sign-up/email", b),
  },
  signOut: () => post("sign-out", {}),
  /** Starts an OAuth sign-in; on success the browser is sent to the provider. */
  signInSocial: async (provider: "github"): Promise<Result> => {
    const res = await post("sign-in/social", { provider, callbackURL: "/traces" });
    const url = (res.data as { url?: string } | null)?.url;
    if (!res.error && url) window.location.href = url;
    return res.error ? res : url ? { error: null } : { error: { message: "Sign-in failed" } };
  },
};

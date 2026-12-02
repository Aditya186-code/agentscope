import { listApiKeys, listProviderKeys } from "@agentscope/db";
import type { Metadata } from "next";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { KeysPanel } from "./keys-panel";
import { ProviderKeyPanel } from "./provider-key-panel";

export const metadata: Metadata = { title: "Settings · AgentScope" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { project } = await requireContext();
  const [keys, providerKeys] = await Promise.all([
    listApiKeys(db, project.projectId),
    listProviderKeys(db, project.projectId),
  ]);
  const anthropic = providerKeys.find((k) => k.provider === "anthropic");
  const endpoint = process.env.AGENTSCOPE_PUBLIC_INGEST_URL ?? "http://localhost:4000";

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[880px] mx-auto px-4 py-6 flex flex-col gap-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-[18px] font-semibold tracking-tight">Settings</h1>
          <p className="text-muted">
            Project <span className="text-fg font-medium">{project.projectName}</span> in{" "}
            {project.orgName}
          </p>
        </div>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">API keys</h2>
            <p className="text-muted max-w-[65ch]">
              Your agent uses a key to send traces to this project. A key is shown once when you
              create it; we only store a hash. Revoked keys stop working immediately.
            </p>
          </div>
          <KeysPanel
            endpoint={endpoint}
            keys={keys.map((k) => ({
              id: k.id,
              name: k.name,
              prefix: k.prefix,
              createdAt: k.createdAt.toISOString(),
              lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
              revokedAt: k.revokedAt?.toISOString() ?? null,
            }))}
          />
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Model provider</h2>
            <p className="text-muted max-w-[65ch]">
              Replays re-run your agent&apos;s LLM calls with this key, billed to your Anthropic
              account. It&apos;s encrypted at rest (AES-256-GCM), only decrypted by the worker when
              a replay runs, and never shown again.
            </p>
          </div>
          <ProviderKeyPanel
            current={
              anthropic
                ? {
                    last4: anthropic.last4,
                    baseUrl: anthropic.baseUrl,
                    updatedAt: anthropic.updatedAt.toISOString(),
                  }
                : null
            }
          />
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[14px] font-semibold">Project</h2>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-faint">Name</dt>
            <dd>{project.projectName}</dd>
            <dt className="text-faint">Project ID</dt>
            <dd className="font-mono text-[12px] break-all">{project.projectId}</dd>
            <dt className="text-faint">Ingest URL</dt>
            <dd className="font-mono text-[12px] break-all">{endpoint}/v1/ingest</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}

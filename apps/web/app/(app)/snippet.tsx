"use client";

import { useState } from "react";

type Lang = "ts" | "python" | "otel";
const LANGS: { id: Lang; label: string }[] = [
  { id: "ts", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "otel", label: "OpenTelemetry" },
];

function code(lang: Lang, apiKey: string, endpoint: string) {
  switch (lang) {
    case "ts":
      return {
        env: `AGENTSCOPE_API_KEY=${apiKey}\nAGENTSCOPE_ENDPOINT=${endpoint}`,
        step: "Wrap your Claude client and your agent run:",
        body: `import Anthropic from "@anthropic-ai/sdk";
import { AgentScope, wrapAnthropic } from "@agentscope/sdk";

const scope = new AgentScope();                    // reads AGENTSCOPE_API_KEY
const claude = wrapAnthropic(new Anthropic(), scope);

await scope.trace("my-agent", { input: question }, async () => {
  const res = await claude.messages.create({ model: "claude-opus-5-5", max_tokens: 1024, messages });
  return res.content;
});
await scope.flush();`,
      };
    case "python":
      return {
        env: `AGENTSCOPE_API_KEY=${apiKey}\nAGENTSCOPE_ENDPOINT=${endpoint}`,
        step: "Decorate your agent and wrap your Claude client:",
        body: `from anthropic import Anthropic
from agentscope import AgentScope, wrap_anthropic

scope = AgentScope()                               # reads AGENTSCOPE_API_KEY
claude = wrap_anthropic(Anthropic(), scope)

@scope.trace(name="my-agent")
def agent(question):
    res = claude.messages.create(model="claude-opus-5-5", max_tokens=1024,
                                 messages=[{"role": "user", "content": question}])
    return res.content[0].text`,
      };
    case "otel":
      return {
        env: `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=${endpoint}/v1/traces\nOTEL_EXPORTER_OTLP_TRACES_HEADERS=Authorization=Bearer ${apiKey}`,
        step: "Any OTLP/HTTP exporter works (OpenLLMetry, OpenInference, the OTel SDKs). GenAI attributes become LLM and tool spans:",
        body: `# e.g. OpenLLMetry (pip install traceloop-sdk): instruments anthropic, openai, langchain…
from traceloop.sdk import Traceloop

Traceloop.init(
    app_name="my-agent",
    api_endpoint="${endpoint}",                    # posts to ${endpoint}/v1/traces
    headers={"Authorization": "Bearer ${apiKey}"},
)`,
      };
  }
}

/** Setup instructions with the real key and endpoint filled in. */
export function Snippet({
  title,
  apiKey,
  endpoint,
}: {
  title: string;
  apiKey: string;
  endpoint: string;
}) {
  const [lang, setLang] = useState<Lang>("ts");
  const c = code(lang, apiKey, endpoint);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 flex-wrap">
        <h3 className="text-[12px] uppercase tracking-wider text-faint">{title}</h3>
        <div role="tablist" aria-label="Language" className="flex gap-1 ml-auto">
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              aria-selected={lang === l.id}
              onClick={() => setLang(l.id)}
              className={`px-2 h-6 rounded text-[12px] ${lang === l.id ? "bg-accent-soft text-accent font-medium" : "text-muted hover:text-fg"}`}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-muted text-[12px]">1. Add to your agent's environment:</p>
      <CodeBlock text={c.env} />
      <p className="text-muted text-[12px]">2. {c.step}</p>
      <CodeBlock text={c.body} />
    </div>
  );
}

function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative group">
      <pre className="font-mono text-[12px] bg-surface border border-line rounded-md p-3 pr-16 overflow-x-auto">
        {text}
      </pre>
      <button
        type="button"
        className="absolute top-1.5 right-1.5 px-2 h-6 rounded border border-line bg-surface text-[11px] text-muted hover:text-fg opacity-0 group-hover:opacity-100 focus:opacity-100"
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {},
          )
        }
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2 items-stretch">
      <code
        title={label}
        className="flex-1 min-w-0 font-mono text-[12px] bg-surface border border-line rounded-md px-3 py-2 break-all select-all"
      >
        {value}
      </code>
      <button
        type="button"
        className="px-3 rounded-md border border-line bg-surface hover:bg-raised text-[12px] shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked: the text is selectable */
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

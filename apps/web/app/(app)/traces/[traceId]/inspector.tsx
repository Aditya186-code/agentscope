"use client";

/**
 * Right-hand panel of the trace page: the selected step's facts, error, and its payload in
 * tabs. Its code loads right after first paint (next/dynamic); payloads load per step.
 */
import dynamic from "next/dynamic";
import { useState } from "react";
import { fmtCost, fmtDuration } from "@/lib/format";
import { CopyButton } from "./copy-button";
import { usePayload } from "./payload";
import { TYPE_COLOR } from "./shared";
import type { Fix, ViewSpan } from "./trace-view";

const INSPECTOR_BTN =
  "h-7 px-2.5 rounded-md border border-line hover:border-accent hover:text-accent text-[12px] font-medium";

// Loaded only when someone opens it.
const AddToDatasetDialog = dynamic(
  () => import("./add-to-dataset").then((m) => m.AddToDatasetDialog),
  { ssr: false },
);
const ReplayDialog = dynamic(() => import("./replay-dialog").then((m) => m.ReplayDialog), {
  ssr: false,
});

export function Inspector({
  traceId,
  span,
  fix,
  onFixUsed,
}: {
  traceId: string;
  span: ViewSpan;
  /** A suggested fix for this span: opens the replay dialog pre-filled. */
  fix: Fix | null;
  onFixUsed: () => void;
}) {
  const { payload, error } = usePayload(traceId, span.id);
  const [replaying, setReplaying] = useState(false);
  const [adding, setAdding] = useState(false);
  // The tab sticks while moving between steps (like devtools); "messages" only applies to LLM steps.
  const [tabPref, setTab] = useState<"messages" | "input" | "output" | "io" | "meta">("messages");
  const dur = span.start != null && span.end != null ? span.end - span.start : null;
  const isLlm = span.type === "llm";
  const tabs = isLlm
    ? ([
        ["messages", "Messages"],
        ["input", "Input"],
        ["output", "Output"],
        ["meta", "Metadata"],
      ] as const)
    : ([
        ["io", "Input & output"],
        ["meta", "Metadata"],
      ] as const);
  const tab = tabs.some(([k]) => k === tabPref) ? tabPref : tabs[0][0];

  return (
    <aside className="lg:w-[44%] lg:max-w-[640px] shrink-0 min-w-0 overflow-auto bg-surface">
      <div className="px-4 py-3 border-b border-line flex flex-col gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`size-2.5 rounded-[2px] shrink-0 ${TYPE_COLOR[span.type] ?? "bg-custom"}`}
          />
          <h2 className="font-semibold text-[14px] truncate">{span.name ?? "(unnamed)"}</h2>
          <span className="text-[11px] font-mono text-faint uppercase">{span.type}</span>
          {span.status === "error" && (
            <span className="text-[11px] font-mono text-error">error</span>
          )}
          {payload && (
            <span className="ml-auto flex gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAdding(true)}
                className={INSPECTOR_BTN}
                title="Save this step's input and output as a test case"
              >
                + Dataset
              </button>
              {isLlm && span.end != null && (
                <button
                  type="button"
                  onClick={() => setReplaying(true)}
                  className={INSPECTOR_BTN}
                  title="Edit the prompt or model and re-run from this step"
                >
                  ↻ Replay from here
                </button>
              )}
            </span>
          )}
        </div>
        {adding && payload && (
          <AddToDatasetDialog
            traceId={traceId}
            spanId={span.id}
            spanType={span.type}
            input={payload.input}
            output={payload.output}
            onClose={() => setAdding(false)}
          />
        )}
        {(replaying || fix) && payload && (
          <ReplayDialog
            traceId={traceId}
            spanId={span.id}
            input={payload.input}
            initial={fix ?? undefined}
            onClose={() => {
              setReplaying(false);
              onFixUsed();
            }}
          />
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
          <Meta k="Duration" v={fmtDuration(dur)} />
          {span.model && <Meta k="Model" v={span.model} />}
          {isLlm && (
            <Meta
              k="Tokens"
              v={`${span.promptTokens ?? 0} in · ${span.completionTokens ?? 0} out${
                span.cacheReadTokens ? ` · ${span.cacheReadTokens} cache read` : ""
              }${span.cacheWriteTokens ? ` · ${span.cacheWriteTokens} cache write` : ""}`}
            />
          )}
          {span.costUsd != null && <Meta k="Cost" v={fmtCost(span.costUsd)} />}
          {span.start != null && <Meta k="Started" v={new Date(span.start).toLocaleTimeString()} />}
        </dl>
        {span.errorMessage && <ErrorBox message={span.errorMessage} />}
      </div>

      <div
        role="tablist"
        aria-label="Step details"
        className="sticky top-0 z-10 bg-surface px-4 h-10 flex items-center gap-1 border-b border-line"
      >
        {tabs.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className="h-7 px-2.5 rounded-control text-xs font-medium text-muted hover:text-fg aria-selected:bg-raised aria-selected:text-fg"
          >
            {l}
          </button>
        ))}
      </div>
      <div className="px-4 py-3 flex flex-col gap-4">
        {error && <p className="text-error text-[12px]">{error}</p>}
        {!payload && !error && <p className="text-faint text-[12px]">Loading input and output…</p>}
        {payload && tab === "messages" && (
          <>
            <Section title="Prompt">
              <LlmInput value={payload.input} />
            </Section>
            <Section title="Response">
              <LlmOutput value={payload.output} />
            </Section>
          </>
        )}
        {payload && (tab === "input" || tab === "io") && (
          <Section title="Input" copy={payload.input}>
            <Json value={payload.input} />
          </Section>
        )}
        {payload && (tab === "output" || tab === "io") && (
          <Section title="Output" copy={payload.output}>
            <Json value={payload.output} />
          </Section>
        )}
        {tab === "meta" && (
          <Section title="Metadata" copy={{ ...span, attributes: payload?.attributes ?? null }}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
              <Meta k="Span ID" v={span.id} />
              <Meta k="Parent" v={span.parentId ?? "(root)"} />
              <Meta k="Type" v={span.type} />
              <Meta k="Status" v={span.status ?? "running"} />
              {span.userId && <Meta k="User" v={span.userId} />}
              {span.sessionId && <Meta k="Session" v={span.sessionId} />}
              {span.tags.length > 0 && <Meta k="Tags" v={span.tags.join(", ")} />}
              {Object.entries(payload?.attributes ?? {}).map(([k, v]) => (
                <Meta key={k} k={k} v={String(v)} />
              ))}
            </dl>
          </Section>
        )}
      </div>
    </aside>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-faint">{k}</dt>
      <dd className="font-mono tabular break-all">{v}</dd>
    </>
  );
}

function Section({
  title,
  copy,
  children,
}: {
  title: string;
  /** Value to copy as JSON (shows a copy button). */
  copy?: unknown;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 min-w-0">
      <h3 className="flex items-center gap-1 text-2xs font-medium uppercase tracking-wider text-faint">
        {title}
        {copy !== undefined && copy !== null && (
          <span className="ml-auto normal-case tracking-normal">
            <CopyButton
              text={typeof copy === "string" ? copy : JSON.stringify(copy, null, 2)}
              label={`Copy ${title.toLowerCase()}`}
            />
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

/** Past this many characters a payload shows trimmed, with "Show all". */
const TRIM_AT = 60_000;

function Json({ value }: { value: unknown }) {
  const [all, setAll] = useState(false);
  if (value === null || value === undefined) return <p className="text-faint text-[12px]">None</p>;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const long = text.length > TRIM_AT && !all;
  return (
    <div className="flex flex-col gap-1.5">
      <pre className="font-mono text-[12px] leading-relaxed bg-raised rounded-control p-3 whitespace-pre-wrap break-words max-h-[560px] overflow-auto">
        {long ? `${text.slice(0, TRIM_AT)}…` : text}
      </pre>
      {long && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="self-start text-xs text-accent hover:underline"
        >
          Show all ({Math.round(text.length / 1024)} KB)
        </button>
      )}
    </div>
  );
}

type Block = {
  type?: string;
  text?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
};

function blocksOf(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

function BlockView({ b }: { b: Block }) {
  switch (b.type) {
    case "text":
      return <p className="whitespace-pre-wrap break-words">{b.text}</p>;
    case "tool_use":
      return (
        <p className="font-mono text-[12px] text-tool break-words">
          → {b.name}({JSON.stringify(b.input)})
        </p>
      );
    case "tool_result": {
      const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
      return (
        <p
          className={`font-mono text-[12px] break-words ${b.is_error ? "text-error" : "text-muted"}`}
        >
          ← {b.is_error ? "error: " : ""}
          {text.length > 400 ? `${text.slice(0, 400)}…` : text}
        </p>
      );
    }
    case "thinking":
    case "redacted_thinking":
      return <p className="text-faint text-[12px] italic">(thinking)</p>;
    default:
      return <p className="font-mono text-[12px] text-faint">[{b.type ?? "block"}]</p>;
  }
}

function Message({ who, content }: { who: string; content: unknown }) {
  const blocks = blocksOf(content);
  return (
    <div className="flex flex-col gap-1 border-l-2 border-line pl-3">
      <span className="text-[11px] uppercase tracking-wider text-faint">{who}</span>
      {blocks.length === 0 ? (
        <p className="text-faint">(empty)</p>
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: static, never reordered
        blocks.map((b, i) => <BlockView key={i} b={b} />)
      )}
    </div>
  );
}

function LlmInput({ value }: { value: unknown }) {
  const v = (value ?? {}) as {
    system?: unknown;
    messages?: Array<{ role: string; content: unknown }>;
    tools?: Array<{ name?: string }>;
  };
  if (!Array.isArray(v.messages)) return <Json value={value} />;
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      {v.system != null && <Message who="system" content={v.system} />}
      {v.messages.map((m, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: messages have no ids and never reorder
        <Message key={i} who={m.role} content={m.content} />
      ))}
      {Array.isArray(v.tools) && v.tools.length > 0 && (
        <p className="text-[12px] text-faint">
          Tools available:{" "}
          <span className="font-mono">{v.tools.map((t) => t.name).join(", ")}</span>
        </p>
      )}
    </div>
  );
}

function LlmOutput({ value }: { value: unknown }) {
  const v = (value ?? {}) as { content?: unknown; stop_reason?: string };
  if (v.content === undefined) return <Json value={value} />;
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <Message who="assistant" content={v.content} />
      {v.stop_reason && (
        <p className="text-[12px] text-faint">
          Stop reason: <span className="font-mono">{v.stop_reason}</span>
        </p>
      )}
    </div>
  );
}

/** First line is the error; the rest (stack frames from the SDK) is muted and collapsible. */
function ErrorBox({ message }: { message: string }) {
  const [head, ...frames] = message.split("\n");
  return (
    <div className="text-[12px] font-mono bg-error-soft rounded-md px-3 py-2 break-words">
      <div className="text-error">{head}</div>
      {frames.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-faint text-[11px] select-none">
            {frames.length} stack frames
          </summary>
          <pre className="mt-1 whitespace-pre-wrap text-muted text-[11px] leading-relaxed">
            {frames.join("\n")}
          </pre>
        </details>
      )}
    </div>
  );
}

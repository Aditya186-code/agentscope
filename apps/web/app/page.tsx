import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { ThemeToggle } from "./theme-toggle";

export const metadata: Metadata = {
  title: "AgentScope · See every step your AI agents take",
  description:
    "Tracing, replay, evals and alerts for AI agents. Find why a run failed, fix the prompt, prove it in CI.",
};

const FEATURES = [
  {
    title: "Every step, as a tree",
    body: "Agent, LLM and tool spans with inputs, outputs, tokens, cost and errors. A waterfall shows where the time went.",
  },
  {
    title: "Replay from any LLM step",
    body: "Change the prompt or model on the step that went wrong and re-run from there, reusing the recorded tool results. Compare side by side.",
  },
  {
    title: "Datasets & evals",
    body: "Turn real runs into test cases in one click. Score experiments with exact, regex, JSON schema or LLM-judge scorers.",
  },
  {
    title: "Fail the PR, not production",
    body: "agentscope eval run compares with your main branch and fails CI on rules like “score drops 5 points” or “cost up 20%”.",
  },
  {
    title: "Alerts that say why",
    body: "Error rate, cost, p95 and eval score drops to Slack or any webhook, with a link straight to the evidence.",
  },
  {
    title: "Bring your stack",
    body: "TypeScript and Python SDKs, MCP tool tracing, and an OpenTelemetry endpoint for the GenAI conventions.",
  },
];

const TREE: { name: string; type: string; ms: number; at: number; err?: boolean; depth: number }[] =
  [
    { name: "support-agent", type: "agent", ms: 2840, at: 0, depth: 0 },
    { name: "claude-opus-5-5", type: "llm", ms: 910, at: 0, depth: 1 },
    { name: "lookup_order", type: "tool", ms: 120, at: 33, depth: 1 },
    { name: "claude-opus-5-5", type: "llm", ms: 760, at: 38, depth: 1 },
    { name: "issue_refund", type: "tool", ms: 340, at: 66, err: true, depth: 1 },
    { name: "claude-opus-5-5", type: "llm", ms: 590, at: 78, depth: 1 },
  ];
const COLOR: Record<string, string> = {
  agent: "bg-agent",
  llm: "bg-llm",
  tool: "bg-tool",
};

export default async function Home() {
  if (await getSession()) redirect("/traces");
  return (
    <div className="flex-1 flex flex-col">
      <header className="h-14 flex items-center gap-6 px-6 max-w-[1120px] w-full mx-auto">
        <span className="flex items-center gap-2 font-semibold tracking-tight text-[15px]">
          <span className="inline-block size-3.5 rounded-[3px] bg-accent" aria-hidden />
          AgentScope
        </span>
        <nav className="ml-auto flex items-center gap-5 text-muted">
          <Link href="/docs/quickstart" className="hover:text-fg">
            Docs
          </Link>
          <Link href="/login" className="hover:text-fg">
            Sign in
          </Link>
          <ThemeToggle />
          <Link
            href="/login?mode=signup"
            className="h-8 px-3 grid place-items-center rounded-md bg-accent text-on-accent font-medium hover:opacity-90"
          >
            Get started
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="max-w-[1120px] mx-auto px-6 pt-16 pb-12 grid lg:grid-cols-[1fr_520px] gap-12 items-center">
          <div className="flex flex-col gap-5">
            <h1 className="text-[40px] leading-[1.1] font-semibold tracking-tight">
              See every step your AI agents take.
            </h1>
            <p className="text-muted text-[16px] leading-relaxed max-w-[520px]">
              AgentScope records each LLM call and tool call your agent makes, shows you why a run
              failed or cost too much, lets you replay the broken step with a fix, and checks every
              pull request against real cases.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/login?mode=signup"
                className="h-10 px-5 grid place-items-center rounded-md bg-accent text-on-accent font-medium hover:opacity-90"
              >
                Get your first trace
              </Link>
              <Link
                href="/docs/quickstart"
                className="h-10 px-5 grid place-items-center rounded-md border border-line bg-surface hover:bg-raised font-medium"
              >
                Read the quickstart
              </Link>
            </div>
            <p className="text-faint text-[12px]">
              Self-hostable · TypeScript, Python, OpenTelemetry
            </p>
          </div>

          <div
            className="rounded-xl border border-line bg-surface shadow-sm overflow-hidden"
            role="img"
            aria-label="A trace of a support agent: three Claude calls and two tool calls, one failed"
          >
            <div className="flex items-center gap-2 px-4 h-10 border-b border-line text-[12px]">
              <span className="font-medium">support-agent</span>
              <span className="px-1.5 rounded bg-error-soft text-error text-[11px] font-medium">
                error
              </span>
              <span className="ml-auto text-faint tabular">2.84 s · $0.0213 · 6.1k tokens</span>
            </div>
            <div className="py-2">
              {TREE.map((s, i) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: static list
                  key={i}
                  className={`grid grid-cols-[200px_1fr] items-center h-8 px-4 text-[12px] ${s.err ? "bg-error-soft/60" : ""}`}
                >
                  <span
                    className="flex items-center gap-2 truncate"
                    style={{ paddingLeft: s.depth * 16 }}
                  >
                    <span className={`size-2 rounded-sm shrink-0 ${COLOR[s.type]}`} />
                    <span className={s.err ? "text-error font-medium" : ""}>{s.name}</span>
                  </span>
                  <span className="relative h-2">
                    <span
                      className={`absolute h-2 rounded-full ${s.err ? "bg-error" : COLOR[s.type]}`}
                      style={{ left: `${s.at}%`, width: `${Math.max((s.ms / 2840) * 100, 3)}%` }}
                    />
                  </span>
                </div>
              ))}
            </div>
            <div className="border-t border-line px-4 py-3 text-[12px] flex flex-col gap-1">
              <span className="text-faint uppercase tracking-wider text-[10px]">issue_refund</span>
              <code className="font-mono text-error">RefundError: amount exceeds order total</code>
              <span className="text-muted">
                Replay from the LLM step before it with an edited prompt →
              </span>
            </div>
          </div>
        </section>

        <section className="max-w-[1120px] mx-auto px-6 pb-16">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-line border border-line rounded-xl overflow-hidden">
            {FEATURES.map((f) => (
              <div key={f.title} className="bg-surface p-5 flex flex-col gap-1.5">
                <h2 className="font-semibold">{f.title}</h2>
                <p className="text-muted leading-relaxed">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="max-w-[1120px] mx-auto px-6 pb-20">
          <div className="rounded-xl border border-line bg-surface p-6 grid md:grid-cols-[1fr_1.4fr] gap-6 items-center">
            <div className="flex flex-col gap-2">
              <h2 className="text-[20px] font-semibold tracking-tight">Three lines to start</h2>
              <p className="text-muted">
                Wrap your Claude client and your agent run. The SDK sends in the background, never
                blocks your code and never throws into it.
              </p>
            </div>
            <pre className="font-mono text-[12px] leading-relaxed bg-bg border border-line rounded-lg p-4 overflow-x-auto">
              {`const scope = new AgentScope();
const claude = wrapAnthropic(new Anthropic(), scope);

await scope.trace("support-agent", async () => {
  // your agent: every Claude call and tool call is recorded
});`}
            </pre>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="max-w-[1120px] mx-auto px-6 h-14 flex items-center gap-5 text-faint text-[12px]">
          <span>AgentScope</span>
          <Link href="/docs/quickstart" className="hover:text-fg">
            Docs
          </Link>
          <Link href="/docs/deploy" className="hover:text-fg">
            Self-host
          </Link>
          <Link href="/login" className="ml-auto hover:text-fg">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}

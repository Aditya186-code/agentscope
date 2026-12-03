/**
 * End-user feedback from the browser (or anywhere with fetch). Import it on its own,
 * `import { sendFeedback } from "@agentscope/sdk/feedback"`, so the rest of the SDK
 * (Node-only) stays out of your frontend bundle. Use a feedback-scoped key: it can only
 * send feedback, so it's safe to ship to browsers.
 */
export interface FeedbackOptions {
  /** Your AgentScope ingest URL, e.g. https://ingest.example.com */
  endpoint: string;
  /** A feedback key (Settings → API keys → Feedback). */
  key: string;
  /** The run being rated: return `span.traceId` from your backend with the answer. */
  traceId: string;
  /** "up", "down", or a score from 0 to 1. */
  score: "up" | "down" | number;
  comment?: string;
  /** Your end user's id. Their next feedback on this run replaces this one. */
  userId?: string;
}

/** Sends feedback; resolves true when accepted. Never throws (feedback isn't worth an error). */
export async function sendFeedback(o: FeedbackOptions): Promise<boolean> {
  try {
    const res = await fetch(`${o.endpoint.replace(/\/+$/, "")}/v1/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${o.key}` },
      body: JSON.stringify({
        traceId: o.traceId,
        score: o.score,
        ...(o.comment ? { comment: o.comment.slice(0, 2000) } : {}),
        ...(o.userId ? { userId: o.userId } : {}),
      }),
      keepalive: true, // still sent if the page is closing
    });
    return res.status === 202;
  } catch {
    return false;
  }
}

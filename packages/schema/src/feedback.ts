import { z } from "zod";

/**
 * End-user feedback on a run, e.g. thumbs up/down from the customer's frontend
 * (`POST /v1/feedback` with a feedback-scoped key). One per trace and user: sending
 * again replaces it.
 */
export const FeedbackInput = z.object({
  traceId: z.string().min(1).max(128),
  /** "up" = 1, "down" = 0, or any score from 0 to 1 (e.g. 4 stars → 0.75). */
  score: z.union([z.literal("up"), z.literal("down"), z.number().min(0).max(1)]),
  comment: z.string().max(2000).optional(),
  /** Your end user's id; feedback from the same user replaces their earlier feedback. */
  userId: z.string().min(1).max(256).optional(),
});
export type FeedbackInput = z.infer<typeof FeedbackInput>;

export const feedbackValue = (score: FeedbackInput["score"]) =>
  score === "up" ? 1 : score === "down" ? 0 : score;

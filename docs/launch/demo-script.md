# Demo video script (≈ 90 s)

Screen 1280×800, dark mode, no cursor jitter. Use the example support agent (`pnpm example`) with one forced failure.

| Time | Shot                                                          | Voice-over                                                                                                     |
| ---- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 0:00 | Landing page                                                  | "Your agent failed. Which step, and why? This is AgentScope."                                                  |
| 0:06 | Empty project → **Create key** → snippet fills with the key   | "Create a key, paste two lines into your agent."                                                               |
| 0:15 | Terminal: `pnpm example`                                      | "Run it."                                                                                                      |
| 0:20 | Traces list updates; red row appears                          | "Every run shows up in seconds. This one failed."                                                              |
| 0:26 | Open trace: tree + waterfall, click failing `issue_refund`    | "Here's every LLM and tool call, with cost. The refund tool failed because the model passed the wrong amount." |
| 0:38 | Click the LLM step before it → **Replay**, edit system prompt | "Fix the prompt on that step and replay from there. Tool results are reused from the original run."            |
| 0:50 | Compare page: original vs replay, deltas                      | "Side by side: the replay succeeds, and costs less."                                                           |
| 0:58 | **+ Dataset** on the trace; Experiments compare page          | "Save it as a test case. Now every prompt change is scored against real failures."                             |
| 1:08 | PR comment from the GitHub Action, failing rule               | "In CI, a change that makes the agent worse fails the PR."                                                     |
| 1:18 | Settings → Alerts → Slack message                             | "And production drops in quality or spikes in cost go to Slack."                                               |
| 1:25 | Landing page with URL                                         | "AgentScope. Link below."                                                                                      |

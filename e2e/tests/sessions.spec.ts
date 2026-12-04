import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** A 3-turn chat with one session id; the user pushes back on the 2nd answer. */
async function sendConversation(key: string) {
  const sessionId = `e2e-chat-${Date.now()}`;
  const turns = [
    ["Where is my order 4471?", "It shipped yesterday."],
    ["No, that's not what I asked. When does it arrive?", "Friday."],
    ["Thanks!", "You're welcome."],
  ];
  const batch = turns.flatMap(([ask, answer], i) => {
    const id = `${sessionId}-${i}`;
    const t = (ms: number) => new Date(Date.now() - 60_000 + i * 10_000 + ms).toISOString();
    return [
      {
        type: "span-start",
        span: {
          id,
          traceId: id,
          name: "support-chat",
          type: "agent",
          startTime: t(0),
          sessionId,
          userId: "user-e2e",
          input: { message: ask },
        },
      },
      { type: "span-end", span: { id, traceId: id, endTime: t(500), output: answer } },
    ];
  });
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);
  return sessionId;
}

test("runs sharing a session id read as one conversation with pushback flagged", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  const sessionId = await sendConversation(key);

  await page.goto("/sessions");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Where is my order 4471?")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });

  await page.getByText("Where is my order 4471?").click();
  await page.waitForURL(`**/sessions/${sessionId}`);
  await expect(page.getByText("Turns 3")).toBeVisible();
  await expect(page.getByText("1 frustrated")).toBeVisible();
  await expect(page.getByText("pushback")).toBeVisible();
  await expect(page.getByText("Friday.")).toBeVisible();

  // List view and newest-first are remembered across reloads.
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("button", { name: "List", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("th", { hasText: "User said" })).toBeVisible();
  await page.getByRole("button", { name: "Newest first" }).click();
  await expect(page.getByRole("button", { name: "Newest first" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(page.locator("tbody tr").first().locator("td").first()).toHaveText("3");
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.getByText("Friday.")).toBeVisible();

  await page.getByRole("link", { name: "As trace list" }).click();
  await expect(page.getByRole("link", { name: /support-chat/ })).toHaveCount(3);
});

import { describe, expect, it } from "vitest";
import { redactEvents, redactPii } from "./pii.ts";

describe("redactPii", () => {
  it("masks emails, phones, cards, SSNs and secrets inside text", () => {
    const text = [
      "Mail jane.doe+support@example.co.uk or call +1 (415) 555-0123 / 415.555.0199.",
      "Card 4242 4242 4242 4242, SSN 123-45-6789.",
      "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345 and AKIAIOSFODNN7EXAMPLE",
      "auth: Bearer abcdefghijklmnopqrstuvwxyz.123456",
    ].join("\n");
    expect(redactPii(text)).toBe(
      [
        "Mail [email] or call [phone] / [phone].",
        "Card [card], SSN [ssn].",
        "key [secret] and [secret]",
        "auth: [secret]",
      ].join("\n"),
    );
  });

  it("leaves ordinary numbers, ids, dates and prices alone", () => {
    const text =
      "Order 1234567890123 shipped 2026-12-03 at 10:15, total $1,299.99, trace 9c24b02, max_tokens 4096, v1.2.3";
    expect(redactPii(text)).toBe(text);
  });

  it("walks nested JSON, keeps keys and non-strings", () => {
    const input = {
      messages: [{ role: "user", content: "I'm bob@acme.io" }],
      max_tokens: 100,
      ok: true,
      none: null,
      "bob@acme.io": "key stays",
    };
    expect(redactPii(input)).toEqual({
      messages: [{ role: "user", content: "I'm [email]" }],
      max_tokens: 100,
      ok: true,
      none: null,
      "bob@acme.io": "key stays",
    });
  });

  it("is fast enough for the worker (1 MB of chat text in well under 100 ms)", () => {
    const chunk = "The customer asked about order 551 and said thanks. Reach me at a@b.io. ";
    const big = chunk.repeat(Math.ceil(1_000_000 / chunk.length));
    const t = performance.now();
    const out = redactPii(big);
    expect(performance.now() - t).toBeLessThan(100);
    expect(out).not.toContain("a@b.io");
  });
});

describe("redactEvents", () => {
  it("masks inputs, outputs and errors; leaves ids, names and attributes alone", () => {
    const start = {
      type: "span-start" as const,
      span: {
        id: "s1",
        traceId: "t1",
        parentId: null,
        name: "lookup a@b.io",
        type: "tool" as const,
        startTime: "2026-12-03T10:00:00.000Z",
        input: { email: "a@b.io" },
        tags: [],
        attributes: { user: "a@b.io" },
      },
    };
    const end = {
      type: "span-end" as const,
      span: {
        id: "s1",
        traceId: "t1",
        endTime: "2026-12-03T10:00:01.000Z",
        output: "sent to +44 20 7946 0958",
        status: "error" as const,
        errorMessage: "Bounce: a@b.io",
      },
    };
    const [s2, e2] = redactEvents([start, end]);
    expect(s2).toMatchObject({ span: { input: { email: "[email]" }, name: "lookup a@b.io" } });
    expect(s2?.span).toMatchObject({ attributes: { user: "a@b.io" } });
    expect(e2).toMatchObject({
      span: { output: "sent to [phone]", errorMessage: "Bounce: [email]" },
    });
    expect(start.span.input.email).toBe("a@b.io"); // the original is not mutated
  });
});

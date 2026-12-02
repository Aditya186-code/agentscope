/**
 * Turns any value into something JSON.stringify can handle, without throwing:
 * circular refs, BigInt, Errors, Maps/Sets, functions. Taken as a snapshot at
 * record time so later mutation by user code doesn't change what we send.
 */
export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) return undefined;
  const seen = new WeakSet<object>();
  try {
    const json = JSON.stringify(value, (_key, v: unknown) => {
      if (typeof v === "bigint") return v.toString();
      if (typeof v === "function")
        return `[Function ${(v as { name?: string }).name || "anonymous"}]`;
      if (v instanceof Error) return { name: v.name, message: v.message };
      if (v instanceof Map) return Object.fromEntries(v);
      if (v instanceof Set) return [...v];
      if (v && typeof v === "object") {
        if (seen.has(v)) return "[Circular]";
        seen.add(v);
      }
      return v;
    });
    return json === undefined ? undefined : JSON.parse(json);
  } catch {
    return String(value);
  }
}

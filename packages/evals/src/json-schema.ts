/**
 * Validates a value against the common subset of JSON Schema that eval
 * outputs need (type, properties, required, additionalProperties, items, enum,
 * const, min/max length/items/value, pattern). Returns the first problem or null.
 * Unknown keywords are ignored. Small on purpose: no ajv on the eval path.
 */
type Schema = Record<string, unknown>;

const typeOf = (v: unknown): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : typeof v === "number" && Number.isInteger(v)
        ? "integer"
        : typeof v;

function typeMatches(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  return actual === t || (t === "number" && actual === "integer");
}

export function validateJsonSchema(value: unknown, schema: Schema, path = "$"): string | null {
  const types = schema.type === undefined ? null : ([] as string[]).concat(schema.type as string);
  if (types && !types.some((t) => typeMatches(value, t)))
    return `${path}: expected ${types.join(" | ")}, got ${typeOf(value)}`;
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))
  )
    return `${path}: not one of ${JSON.stringify(schema.enum)}`;
  if ("const" in schema && JSON.stringify(schema.const) !== JSON.stringify(value))
    return `${path}: expected ${JSON.stringify(schema.const)}`;

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength)
      return `${path}: shorter than ${schema.minLength}`;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength)
      return `${path}: longer than ${schema.maxLength}`;
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value))
      return `${path}: doesn't match ${schema.pattern}`;
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum)
      return `${path}: below ${schema.minimum}`;
    if (typeof schema.maximum === "number" && value > schema.maximum)
      return `${path}: above ${schema.maximum}`;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems)
      return `${path}: fewer than ${schema.minItems} items`;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
      return `${path}: more than ${schema.maxItems} items`;
    if (schema.items && typeof schema.items === "object")
      for (const [i, item] of value.entries()) {
        const err = validateJsonSchema(item, schema.items as Schema, `${path}[${i}]`);
        if (err) return err;
      }
  }
  if (typeOf(value) === "object") {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required as string[] | undefined) ?? [])
      if (!(key in obj)) return `${path}: missing "${key}"`;
    for (const [key, v] of Object.entries(obj)) {
      if (props[key]) {
        const err = validateJsonSchema(v, props[key], `${path}.${key}`);
        if (err) return err;
      } else if (schema.additionalProperties === false) return `${path}: unexpected "${key}"`;
    }
  }
  return null;
}

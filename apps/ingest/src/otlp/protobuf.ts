import type {
  AnyValue,
  ExportTraceServiceRequest,
  KeyValue,
  OtlpEvent,
  OtlpSpan,
} from "./types.ts";

/**
 * Minimal decoder for OTLP `ExportTraceServiceRequest` protobuf (the default
 * OTel exporter format), producing the OTLP JSON shape. Only the fields we map
 * are read; everything else is skipped by wire type. No protobuf dependency.
 */
class Reader {
  pos = 0;
  constructor(
    readonly buf: Uint8Array,
    readonly end = buf.length,
  ) {}
  varint(): bigint {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (this.pos >= this.end) throw new Error("truncated varint");
      const b = this.buf[this.pos++] as number;
      result |= BigInt(b & 0x7f) << shift;
      if (b < 0x80) return result;
      shift += 7n;
      if (shift > 70n) throw new Error("varint too long");
    }
  }
  int(): number {
    return Number(this.varint());
  }
  fixed64(): bigint {
    if (this.pos + 8 > this.end) throw new Error("truncated fixed64");
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getBigUint64(
      0,
      true,
    );
    this.pos += 8;
    return v;
  }
  double(): number {
    if (this.pos + 8 > this.end) throw new Error("truncated double");
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getFloat64(0, true);
    this.pos += 8;
    return v;
  }
  bytes(): Uint8Array {
    const len = this.int();
    if (this.pos + len > this.end) throw new Error("truncated bytes");
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  sub(): Reader {
    const len = this.int();
    if (this.pos + len > this.end) throw new Error("truncated message");
    const r = new Reader(this.buf, this.pos + len);
    r.pos = this.pos;
    this.pos += len;
    return r;
  }
  skip(wire: number) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos += this.int();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`unsupported wire type ${wire}`);
    if (this.pos > this.end) throw new Error("truncated field");
  }
  /** Calls `fn(field, wire)` per field; `fn` returns false to skip. */
  each(fn: (field: number, wire: number) => boolean | undefined) {
    while (this.pos < this.end) {
      const tag = this.int();
      const field = tag >>> 3;
      const wire = tag & 7;
      if (fn(field, wire) === false) this.skip(wire);
    }
  }
}

const utf8 = new TextDecoder();
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function anyValue(r: Reader): AnyValue {
  const v: AnyValue = {};
  r.each((f, w) => {
    if (f === 1 && w === 2) v.stringValue = utf8.decode(r.bytes());
    else if (f === 2 && w === 0) v.boolValue = r.varint() !== 0n;
    else if (f === 3 && w === 0) v.intValue = BigInt.asIntN(64, r.varint()).toString();
    else if (f === 4 && w === 1) v.doubleValue = r.double();
    else if (f === 5 && w === 2) {
      const s = r.sub();
      const values: AnyValue[] = [];
      s.each((f2, w2) => (f2 === 1 && w2 === 2 ? void values.push(anyValue(s.sub())) : false));
      v.arrayValue = { values };
    } else if (f === 6 && w === 2) {
      const s = r.sub();
      const values: KeyValue[] = [];
      s.each((f2, w2) => (f2 === 1 && w2 === 2 ? void values.push(keyValue(s.sub())) : false));
      v.kvlistValue = { values };
    } else if (f === 7 && w === 2) v.bytesValue = Buffer.from(r.bytes()).toString("base64");
    else return false;
  });
  return v;
}

function keyValue(r: Reader): KeyValue {
  const kv: KeyValue = { key: "" };
  r.each((f, w) => {
    if (f === 1 && w === 2) kv.key = utf8.decode(r.bytes());
    else if (f === 2 && w === 2) kv.value = anyValue(r.sub());
    else return false;
  });
  return kv;
}

function event(r: Reader): OtlpEvent {
  const e: OtlpEvent = { attributes: [] };
  r.each((f, w) => {
    if (f === 1 && w === 1) e.timeUnixNano = r.fixed64().toString();
    else if (f === 2 && w === 2) e.name = utf8.decode(r.bytes());
    else if (f === 3 && w === 2) e.attributes?.push(keyValue(r.sub()));
    else return false;
  });
  return e;
}

function span(r: Reader): OtlpSpan {
  const s: OtlpSpan = { attributes: [], events: [] };
  r.each((f, w) => {
    if (w === 2 && (f === 1 || f === 2 || f === 4)) {
      const id = hex(r.bytes());
      if (f === 1) s.traceId = id;
      else if (f === 2) s.spanId = id;
      else s.parentSpanId = id;
    } else if (f === 5 && w === 2) s.name = utf8.decode(r.bytes());
    else if (f === 6 && w === 0) s.kind = r.int();
    else if (f === 7 && w === 1) s.startTimeUnixNano = r.fixed64().toString();
    else if (f === 8 && w === 1) s.endTimeUnixNano = r.fixed64().toString();
    else if (f === 9 && w === 2) s.attributes?.push(keyValue(r.sub()));
    else if (f === 11 && w === 2) s.events?.push(event(r.sub()));
    else if (f === 15 && w === 2) {
      const st = r.sub();
      const status: { code?: number; message?: string } = {};
      st.each((f2, w2) => {
        if (f2 === 2 && w2 === 2) status.message = utf8.decode(st.bytes());
        else if (f2 === 3 && w2 === 0) status.code = st.int();
        else return false;
      });
      s.status = status;
    } else return false;
  });
  return s;
}

export function decodeTraceRequest(buf: Uint8Array): ExportTraceServiceRequest {
  const r = new Reader(buf);
  const out: ExportTraceServiceRequest = { resourceSpans: [] };
  r.each((f, w) => {
    if (f !== 1 || w !== 2) return false;
    const rs = r.sub();
    const resourceSpans: NonNullable<ExportTraceServiceRequest["resourceSpans"]>[number] = {
      scopeSpans: [],
    };
    rs.each((f2, w2) => {
      if (f2 === 1 && w2 === 2) {
        const res = rs.sub();
        const attributes: KeyValue[] = [];
        res.each((f3, w3) =>
          f3 === 1 && w3 === 2 ? void attributes.push(keyValue(res.sub())) : false,
        );
        resourceSpans.resource = { attributes };
      } else if (f2 === 2 && w2 === 2) {
        const ss = rs.sub();
        const spans: OtlpSpan[] = [];
        let scopeName: string | undefined;
        ss.each((f3, w3) => {
          if (f3 === 1 && w3 === 2) {
            const sc = ss.sub();
            sc.each((f4, w4) => {
              if (f4 !== 1 || w4 !== 2) return false;
              scopeName = utf8.decode(sc.bytes());
            });
          } else if (f3 === 2 && w3 === 2) spans.push(span(ss.sub()));
          else return false;
        });
        resourceSpans.scopeSpans?.push({ scope: { name: scopeName }, spans });
      } else return false;
    });
    out.resourceSpans?.push(resourceSpans);
  });
  return out;
}

import type { PipelineBoundaryValidationError } from "../core/pipeline-validation.js";
import type { StandardSchemaV1 } from "../core/pipeline-types.js";
import {
  wireCustom,
  wireNumber,
  wireObject,
  wireOptional,
  wireRefine,
  wireString,
  type WireSchema,
} from "../tracing/wire-schema.js";
import { MAX_OUTPUT_BYTES } from "./default-tool-limits.js";

const encoder = new TextEncoder();

export function boundedText(
  maxLength: number,
  unit: "code units" | "UTF-8 bytes",
  allowEmpty = false
) {
  const string = wireString({ allowEmpty });
  return wireRefine(
    string,
    (value, path) => {
      const size = unit === "code units" ? value.length : encoder.encode(value).length;
      if (size > maxLength)
        throw new Error(`${path} exceeds ${maxLength} ${unit} by ${size - maxLength}`);
    },
    { ...string.jsonSchema, maxLength }
  );
}

export const toolPath = boundedText(4096, "code units");
export const toolCount = wireNumber({ integer: true, minimum: 0 });
export const toolNull = wireCustom<null>({ type: "null" }, (value) => {
  if (value !== null) throw new Error("Expected null");
  return null;
});

export function boundedInt(minimum: number, maximum: number) {
  const number = wireNumber({ integer: true, minimum });
  return wireRefine(
    number,
    (value, path) => {
      if (value > maximum) throw new Error(`${path} exceeds ${maximum} by ${value - maximum}`);
    },
    { ...number.jsonSchema, maximum }
  );
}

export function checkToolOutputBytes(parts: readonly string[]) {
  let bytes = 0;
  for (const part of parts) {
    bytes += encoder.encode(part).length;
    if (bytes > MAX_OUTPUT_BYTES)
      throw new Error(`Tool output content exceeds ${MAX_OUTPUT_BYTES} UTF-8 bytes`);
  }
}

export function optionalToolField<T>(schema: WireSchema<T>) {
  return wireOptional(
    wireCustom<T | null>({ anyOf: [schema.jsonSchema, { type: "null" }] }, (value, path) =>
      value === null ? null : schema.decode(value, path)
    )
  );
}

export function toolObject<const Shape extends Readonly<Record<string, WireSchema<unknown>>>>(
  shape: Shape,
  check?: (value: ReturnType<ReturnType<typeof wireObject<Shape>>["decode"]>) => void
) {
  const schema = wireObject(shape);
  const fields = Object.keys(shape);
  // Models supply nullable options explicitly, application calls may omit them.
  const descriptor = () => ({ ...schema.jsonSchema, required: fields });
  return toolDecoder("tubeless", { input: descriptor, output: descriptor }, (value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const extra = Object.keys(value).find((key) => !Object.hasOwn(shape, key));
      if (extra !== undefined) throw new Error(`Unknown tool argument: ${extra.slice(0, 128)}`);
    }
    const decoded = schema.decode(value, "tool");
    check?.(decoded);
    return decoded;
  });
}

const trustedDecoders = new WeakSet<object>();

/** Only harness-owned decoders produce messages safe to send to a model. */
export function toolDecoder<T>(
  vendor: string,
  jsonSchema: NonNullable<StandardSchemaV1["~standard"]["jsonSchema"]>,
  decode: (value: unknown) => T
): StandardSchemaV1<T> {
  const schema: StandardSchemaV1<T> = {
    "~standard": {
      version: 1,
      vendor,
      jsonSchema,
      validate(value) {
        try {
          return { value: decode(value) };
        } catch (error) {
          return { issues: [{ message: error instanceof Error ? error.message : String(error) }] };
        }
      },
    },
  };
  trustedDecoders.add(schema["~standard"].validate);
  return schema;
}

export function inputErrorMessage(
  schema: StandardSchemaV1,
  error: PipelineBoundaryValidationError
): string {
  if (trustedDecoders.has(schema["~standard"].validate)) return error.message.slice(0, 4096);
  const paths = error.issues
    .slice(0, 8)
    .map(({ path }) => (path?.length ? path.join(".") : "input"));
  return `Invalid tool arguments: ${paths.join(", ")}. Check the tool's input schema.`.slice(
    0,
    4096
  );
}

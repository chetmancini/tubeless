import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { compilePipelineDocument } from "./project-compiler.js";
import { PipelineDocumentError, validatePipelineDocument } from "./project-document.js";

const jsonSchema = JSON.parse(
  readFileSync(new URL("../../docs/pipeline-document.schema.json", import.meta.url), "utf8")
);
const validateJsonSchema = new Ajv2020({
  strict: true,
  strictRequired: false,
  validateFormats: false,
}).compile(jsonSchema);
const pipeline = { steps: [{ id: "work", run: "work" }], finalize: { run: "done" } };
const document = { version: 1, pipelines: { example: pipeline } };

describe("pipeline document JSON Schema", () => {
  it("publishes a stable schema identity and a date annotation for editors", () => {
    expect(jsonSchema).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: "https://tubeless.io/schemas/pipeline-document-v1.schema.json",
      $defs: {
        metadata: {
          properties: {
            date: { format: "date" },
          },
        },
      },
    });
  });
});

describe("validatePipelineDocument", () => {
  it.each([
    ["minimal document", document],
    ["empty optional metadata", { ...document, metadata: {} }],
    [
      "document metadata",
      {
        ...document,
        metadata: {
          name: "Peloton",
          description: "Race day",
          authors: ["Maintainer"],
          date: "2024-02-29",
        },
      },
    ],
    ["editor association", { ...document, $schema: "https://example.invalid/no-fetch.json" }],
    [
      "dry-run handler",
      {
        version: 1,
        pipelines: {
          example: {
            ...pipeline,
            steps: [
              { id: "work", run: "work", dryRun: { run: "preview" }, outputSchema: "result" },
            ],
          },
        },
      },
    ],
    [
      "all graph fields",
      {
        version: 1,
        pipelines: {
          example: {
            ...pipeline,
            name: "Example pipeline",
            description: "Run the full example workflow.",
            optionsSchema: "options",
            resultSchema: "result",
            targets: ["work"],
            steps: [
              {
                id: "work",
                run: "work",
                name: "Work",
                description: "Do work",
                dependsOn: ["other"],
                optionalDependsOn: [],
                skipAfterFailureOf: [],
                dryRun: "skip",
              },
            ],
          },
        },
      },
    ],
    [
      "runtime skip and child composition",
      {
        version: 1,
        pipelines: {
          parent: {
            steps: [
              {
                id: "single",
                fromPipeline: { pipeline: "child", adapter: "single" },
                skip: "skipSingle",
                dryRun: "skip",
              },
              {
                id: "many",
                forEachPipeline: { pipeline: "child", adapter: "many" },
              },
            ],
            finalize: { run: "done" },
          },
          child: pipeline,
        },
      },
    ],
  ])("accepts %s in both validators", (_label, value) => {
    expect(validateJsonSchema(value), JSON.stringify(validateJsonSchema.errors)).toBe(true);
    expect(() => validatePipelineDocument(value)).not.toThrow();
  });

  const invalidDocuments = [
    null,
    [],
    { ...document, version: 2 },
    { ...document, version: "1" },
    { ...document, pipelines: {} },
    { ...document, pipelines: { " ": pipeline } },
    { ...document, $schema: " " },
    { ...document, metadata: null },
    { ...document, metadata: { name: " " } },
    { ...document, metadata: { description: 1 } },
    { ...document, metadata: { authors: "Maintainer" } },
    { ...document, metadata: { authors: [""] } },
    { ...document, metadata: { date: "2026-09-17T00:00:00Z" } },
    { ...document, metadata: { typo: "unknown" } },
    { ...document, typo: true },
    { version: 1, pipelines: { example: { ...pipeline, steps: [] } } },
    { version: 1, pipelines: { example: { ...pipeline, name: " " } } },
    { version: 1, pipelines: { example: { ...pipeline, description: 1 } } },
    {
      version: 1,
      pipelines: {
        example: { ...pipeline, steps: [{ id: "work", run: "work", dryRun: "preview" }] },
      },
    },
    {
      version: 1,
      pipelines: {
        example: { ...pipeline, steps: [{ id: "work", run: "work", dependsOn: "other" }] },
      },
    },
    {
      version: 1,
      pipelines: { example: { ...pipeline, steps: [{ id: "work" }] } },
    },
    {
      version: 1,
      pipelines: {
        example: {
          ...pipeline,
          steps: [
            {
              id: "work",
              run: "work",
              fromPipeline: { pipeline: "child", adapter: "single" },
            },
          ],
        },
      },
    },
    {
      version: 1,
      pipelines: {
        example: {
          ...pipeline,
          steps: [
            {
              id: "work",
              fromPipeline: { pipeline: "child", adapter: "single", typo: true },
            },
          ],
        },
      },
    },
    {
      version: 1,
      pipelines: {
        example: {
          ...pipeline,
          steps: [
            {
              id: "work",
              forEachPipeline: { pipeline: "child", adapter: "many" },
              outputSchema: "result",
            },
          ],
        },
      },
    },
    {
      version: 1,
      pipelines: {
        example: {
          ...pipeline,
          steps: [
            {
              id: "work",
              fromPipeline: { pipeline: "child", adapter: "single" },
              dryRun: { run: "preview" },
            },
          ],
        },
      },
    },
    {
      version: 1,
      pipelines: { example: { ...pipeline, finalize: { run: "done", unknown: true } } },
    },
    { version: 1, pipelines: { example: { ...pipeline, targets: [4] } } },
  ];
  it.each(invalidDocuments.map((value) => [value] as const))(
    "rejects invalid documents in both validators: %j",
    (value) => {
      expect(validateJsonSchema(value)).toBe(false);
      expect(() => validatePipelineDocument(value)).toThrow(PipelineDocumentError);
    }
  );

  it.each(["2025-02-29", "2026-04-31"])(
    "rejects nonexistent calendar date %s at runtime",
    (date) => {
      const value = { ...document, metadata: { date } };
      expect(validateJsonSchema(value)).toBe(true);
      expect(() => validatePipelineDocument(value)).toThrow(
        "$.metadata.date: Expected a valid YYYY-MM-DD date"
      );
    }
  );

  it("preserves a snapshot of metadata without changing graph semantics or calling handlers", () => {
    const metadata = { name: "Peloton", authors: ["Maintainer"], date: "2026-09-17" };
    const validated = validatePipelineDocument({ ...document, metadata });
    expect(validated.metadata).toEqual(metadata);
    metadata.authors.push("Another maintainer");
    expect(validated.metadata?.authors).toEqual(["Maintainer"]);
    const registry = {
      steps: {
        work: () => {
          throw new Error("must not execute");
        },
      },
      finalizers: { done: () => undefined },
    };
    expect(compilePipelineDocument(validated, registry).get("example").plan()).toEqual(
      compilePipelineDocument(document, registry).get("example").plan()
    );
  });

  it("preserves pipeline presentation through compilation", () => {
    const compiled = compilePipelineDocument(
      {
        version: 1,
        pipelines: {
          example: {
            ...pipeline,
            name: "Example pipeline",
            description: "Run the example workflow.",
          },
        },
      },
      { steps: { work: () => true }, finalizers: { done: () => true } }
    ).get("example");

    expect(compiled).toMatchObject({
      id: "example",
      name: "Example pipeline",
      description: "Run the example workflow.",
    });
  });

  it("leaves semantic graph checking to compilation", () => {
    const value = { version: 1, pipelines: { example: { ...pipeline, targets: ["missing"] } } };
    expect(validateJsonSchema(value)).toBe(true);
    expect(() => validatePipelineDocument(value)).not.toThrow();
    expect(() =>
      compilePipelineDocument(value, { steps: { work: () => 1 }, finalizers: { done: () => 1 } })
    ).toThrow('Unknown step "missing"');
  });
});

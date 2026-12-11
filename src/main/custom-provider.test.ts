import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { CustomProvider } from "./inference/providers/custom";

const DailyDraft = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  themes: z.array(z.string()).max(12),
  accomplishments: z.array(z.string()).max(12),
  decisions: z.array(z.string()).max(12),
  unfinishedWork: z.array(z.string()).max(12),
  recurringPatterns: z.array(z.string()).max(12),
}).strict();

// Structured output is unavailable without a supporting gateway, so the plain
// content path is exercised through the same stub: parse() rejects and the
// provider falls back to generatePlainContent.
function plainClient(answer: object) {
  return structuredClient(answer);
}

function structuredClient(answer: object) {
  return {
    chat: {
      completions: {
        parse: async () => {
          throw new Error("response_format unsupported");
        },
        create: async () => ({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
          usage: { completion_tokens_details: { reasoning_tokens: 0 } },
        }),
      },
    },
  } as never;
}

const request = {
  instructions: "Synthetic instructions",
  input: "Evidence follows.",
  schema: DailyDraft,
  schemaName: "daily_rollup",
  maxOutputTokens: 750,
};

test("rejects an unrecognized key so the strict schema still fails without repair", async () => {
  const provider = new CustomProvider("synthetic", "synthetic-model", "http://127.0.0.1:1", plainClient({}));
  const schema = z.object({ title: z.string() }).strict();
  await assert.rejects(
    provider.generate({
      instructions: "x",
      input: "y",
      schema: schema as never,
      schemaName: "s",
      maxOutputTokens: 10,
    })
  );
  assert.ok(provider);
});

test("wraps a collapsed single-string list back into an array", async () => {
  const answer = {
    title: "Debugged OpenHistory inference failures",
    summary: "- Captured traffic\n- Patched the provider",
    themes: "OpenHistory inference debugging",
    accomplishments: ["Captured the failing request"],
    decisions: ["Patch the plain-content repair path"],
    unfinishedWork: [],
    recurringPatterns: ["Repeated provider shape mismatches"],
  };
  const provider = new CustomProvider("synthetic", "synthetic-model", "http://127.0.0.1:1", plainClient(answer));

  const result = await provider.generate(request);

  assert.deepEqual(result.themes, ["OpenHistory inference debugging"]);
  assert.equal(result.title, answer.title);
});

test("drops model-invented keys instead of discarding the whole draft", async () => {
  const answer = {
    title: "Debugged OpenHistory inference failures",
    summary: "- Captured traffic",
    themes: ["OpenHistory inference debugging"],
    accomplishments: [],
    decisions: [],
    unfinishedWork: [],
    recurringPatterns: [],
    highlights: ["Invented by the model"],
    notes: "Invented by the model",
  };
  const provider = new CustomProvider("synthetic", "synthetic-model", "http://127.0.0.1:1", plainClient(answer));

  const result = await provider.generate(request);

  assert.equal(result.title, answer.title);
  assert.equal("highlights" in result, false);
  assert.equal("notes" in result, false);
});

test("recovers a draft that is both collapsed and carrying extra keys", async () => {
  const answer = {
    title: "Debugged OpenHistory inference failures",
    summary: "- Captured traffic",
    themes: "OpenHistory inference debugging",
    accomplishments: "Captured the failing request",
    decisions: [],
    unfinishedWork: [],
    recurringPatterns: [],
    highlights: ["Invented"],
  };
  const provider = new CustomProvider("synthetic", "synthetic-model", "http://127.0.0.1:1", structuredClient(answer));

  const result = await provider.generate(request);

  assert.deepEqual(result.themes, ["OpenHistory inference debugging"]);
  assert.deepEqual(result.accomplishments, ["Captured the failing request"]);
});

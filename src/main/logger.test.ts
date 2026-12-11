import assert from "node:assert/strict";
import test from "node:test";
import { currentLogLevel, isDebugEnabled, preview, redactSecrets, setLogLevel } from "./logger";

test("redacts bearer tokens and api key fields", () => {
  const text = redactSecrets(
    'Authorization: Bearer sk-abcdefgh12345678 {"api_key":"sk-zzzzzzzz99999999","apiKey":"plainsecret"}'
  );
  assert(!text.includes("sk-abcdefgh12345678"));
  assert(!text.includes("sk-zzzzzzzz99999999"));
  assert(!text.includes("plainsecret"));
});

test("redacts a short key that still matches the sk- prefix", () => {
  assert(!redactSecrets("key sk-B8FBBHqcGv4fkCZuA").includes("B8FBBHqc"));
});

test("preview truncates long payloads and keeps a digest", () => {
  const long = "x".repeat(5000);
  const shown = preview(long, 100);
  assert(shown.length < 200);
  assert(shown.includes("sha256:"));
  assert(shown.startsWith("x".repeat(100)));
});

test("preview leaves short payloads intact", () => {
  assert.equal(preview("short value", 100), "short value");
});

test("log level gates debug output", () => {
  const original = currentLogLevel();
  try {
    setLogLevel("info");
    assert.equal(isDebugEnabled(), false);
    setLogLevel("debug");
    assert.equal(isDebugEnabled(), true);
  } finally {
    setLogLevel(original);
  }
});

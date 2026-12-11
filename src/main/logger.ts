import { createHash } from "node:crypto";

export type LogLevel = "error" | "warn" | "info" | "debug";

const LEVEL_ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

const LEVEL_NAMES: Record<LogLevel, string> = {
  error: "ERROR",
  warn: "WARN ",
  info: "INFO ",
  debug: "DEBUG"
};

function configuredLevel(): LogLevel {
  const raw = (process.env.OPENHISTORY_LOG_LEVEL ?? "info").trim().toLowerCase();
  if (raw === "trace" || raw === "verbose") return "debug";
  if (raw === "error" || raw === "warn" || raw === "info" || raw === "debug") return raw;
  return "info";
}

let threshold = LEVEL_ORDER[configuredLevel()];

export function setLogLevel(level: LogLevel): void {
  threshold = LEVEL_ORDER[level];
}

export function currentLogLevel(): LogLevel {
  const entry = Object.entries(LEVEL_ORDER).find(([, order]) => order === threshold);
  return (entry?.[0] as LogLevel | undefined) ?? "info";
}

export function isDebugEnabled(): boolean {
  return threshold >= LEVEL_ORDER.debug;
}

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/gi,
  /"api_?key"\s*:\s*"[^"]*"/gi,
  /"apiKey"\s*:\s*"[^"]*"/g
];

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((value, pattern) => value.replace(pattern, "[redacted]"), text);
}

function describe(value: unknown): string {
  if (value === undefined) return "";
  try {
    const text = JSON.stringify(value, replacer);
    return text === undefined ? "" : ` ${redactSecrets(text)}`;
  } catch {
    return " [unserializable]";
  }
}

function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

function emit(level: LogLevel, scope: string, message: string, context?: unknown): void {
  if (LEVEL_ORDER[level] > threshold) return;
  const line = `[openhistory] ${new Date().toISOString()} ${LEVEL_NAMES[level]} [${scope}] ${redactSecrets(message)}${describe(context)}`;
  if (level === "error" || level === "warn") process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

export interface Logger {
  error: (message: string, context?: unknown) => void;
  warn: (message: string, context?: unknown) => void;
  info: (message: string, context?: unknown) => void;
  debug: (message: string, context?: unknown) => void;
  child: (scope: string) => Logger;
}

export function createLogger(scope: string): Logger {
  return {
    error: (message, context) => emit("error", scope, message, context),
    warn: (message, context) => emit("warn", scope, message, context),
    info: (message, context) => emit("info", scope, message, context),
    debug: (message, context) => emit("debug", scope, message, context),
    child: (childScope) => createLogger(`${scope}:${childScope}`)
  };
}

// Logging full prompts and model drafts exposes recorded activity, so previews
// are opt-in and never carry more than a short head of the payload.
export function preview(value: unknown, limit = 600): string {
  const text = typeof value === "string" ? value : describe(value).trim();
  if (text.length <= limit) return text;
  const digest = createHash("sha256").update(text).digest("hex").slice(0, 12);
  return `${text.slice(0, limit)}…(+${text.length - limit} chars, sha256:${digest})`;
}

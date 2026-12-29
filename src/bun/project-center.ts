import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  emptyProjectSettings, projectExtensions, projectModel, type ProjectExtensions,
  type ProjectServer, type ProjectSettings, type ProjectView,
} from "../shared/project-center.ts";
import { isPlainDirBelow, readTextNoFollow } from "./no-follow.ts";
import { registerLogSecret } from "./core-log.ts";

const MAX_BYTES = 192 * 1024;
type Stored = { revision: string; settings: ProjectSettings; key: string };
export class ProjectError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ProjectError(message);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function field(raw: unknown, label: string, max = 256, optional = false): string {
  ensure(typeof raw === "string" && raw.length <= max && !/[\x00-\x1f\x7f]/.test(raw), `Invalid ${label}.`);
  const out = raw.trim();
  ensure(optional || out, `Enter ${label}.`);
  return out;
}
function flag(raw: unknown) {
  ensure(typeof raw === "boolean", "Invalid switch value.");
  return raw;
}
function list<T>(raw: unknown, parse: (item: Record<string, unknown>) => T, id: (item: T) => string): T[] {
  ensure(Array.isArray(raw) && raw.length <= 64, "Expected a list of up to 64 entries.");
  const seen = new Set<string>();
  return raw.map((entry) => {
    ensure(record(entry), "Invalid project entry.");
    const item = parse(entry);
    ensure(!seen.has(id(item)), "Duplicate entry. Check names and paths.");
    seen.add(id(item));
    return item;
  });
}

export function proxyBaseUrl(raw: unknown): string {
  const value = field(raw, "CLIProxyAPI URL", 2048);
  let u: URL;
  try { u = new URL(value); } catch { throw new ProjectError("Enter a valid CLIProxyAPI URL."); }
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
  ensure(u.protocol === "https:" || (local && u.protocol === "http:"), "Use HTTPS or a local HTTP endpoint.");
  ensure(!u.username && !u.password && !u.search && !u.hash, "Remove credentials, query and fragment from the URL.");
  return u.href.replace(/\/+$/, "").replace(/\/v1$/, "");
}

function model(raw: unknown): string {
  const id = field(raw, "model ID", 256, true);
  ensure(!id || /^[a-zA-Z0-9][a-zA-Z0-9._:+/@()~-]*$/.test(id), "Invalid model ID.");
  return id;
}
function parseServer(entry: Record<string, unknown>): ProjectServer {
  const name = field(entry.name, "MCP server name", 64);
  ensure(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) && !["pipeline", "constructor", "prototype"].includes(name.toLowerCase()), "Choose a unique MCP name using letters, numbers, - or _. The name pipeline is reserved.");
  const target = field(entry.target, "command or server URL", 2048);
  const type = entry.type;
  ensure(type === "stdio" || type === "http" || type === "sse", "Unknown MCP transport.");
  ensure(Array.isArray(entry.args) && entry.args.length <= 64 && entry.args.every((v) =>
    typeof v === "string" && v.length <= 4096 && !v.includes("\0")), "Invalid arguments.");
  if (type !== "stdio") {
    ensure(URL.canParse(target), "Enter an HTTP or HTTPS MCP URL.");
    const u = new URL(target);
    ensure(["http:", "https:"].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash, "Use a plain HTTP or HTTPS server URL.");
  }
  return { name, type, enabled: flag(entry.enabled), target, args: type === "stdio" ? entry.args : [] };
}
export function parseProjectSettings(value: unknown): ProjectSettings {
  ensure(record(value) && record(value.proxy), "Invalid project settings.");
  const proxy = { baseUrl: proxyBaseUrl(value.proxy.baseUrl), enabled: flag(value.proxy.enabled), model: model(value.proxy.model) };
  const agents = list(value.agents, (a) => {
    ensure(typeof a.instructions === "string" && !a.instructions.includes("\0") && a.instructions.length <= 12000, "Limit agent instructions to 12,000 characters.");
    return { profileId: field(a.profileId, "agent ID"), model: model(a.model), instructions: a.instructions.trim() };
  }, (a) => a.profileId);
  const defaultAgent = field(value.defaultAgent, "default agent", 256, true);
  ensure(!defaultAgent || agents.some((a) => a.profileId === defaultAgent), "Select a default agent from this project.");
  const plugins = list(value.plugins, (p) => {
    const path = field(p.path, "plugin directory", 4096);
    ensure(isAbsolute(path), "Enter the absolute path of a local plugin directory.");
    return { path: resolve(path), enabled: flag(p.enabled) };
  }, (p) => p.path);
  return { proxy, agents, defaultAgent, plugins, servers: list(value.servers, parseServer, (s) => s.name), strictMcp: flag(value.strictMcp) };
}

// Never load a provider, server command or plugin path from the repository.
// A single private file makes the credential and its exact endpoint change atomically.
function location(root: string, project: string) {
  const dir = join(root, "project-center");
  const name = createHash("sha256").update(resolve(project)).digest("hex");
  return { dir, file: join(dir, name + ".json") };
}
function read(root: string, project: string): Stored {
  const { dir, file } = location(root, project);
  try {
    if (!isPlainDirBelow(root, dir)) {
      // readTextNoFollow must not traverse a redirected settings directory.
      if (existsSync(dir)) throw new Error();
      return { revision: "", settings: emptyProjectSettings(), key: "" };
    }
    const raw: unknown = JSON.parse(readTextNoFollow(file, { maxBytes: MAX_BYTES }));
    ensure(record(raw) && raw.version === 1 && typeof raw.key === "string" && typeof raw.revision === "string", "Invalid settings.");
    const settings = parseProjectSettings(raw.settings);
    if (settings.proxy.enabled && (!settings.proxy.model || !raw.key)) throw new Error();
    registerLogSecret(raw.key);
    return { revision: raw.revision, settings, key: raw.key };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { revision: "", settings: emptyProjectSettings(), key: "" };
    throw new ProjectError("Cannot read Project Center settings. Check the local settings file.", 500);
  }
}
function view({ revision, settings, key }: Stored): ProjectView {
  return { revision, settings, hasKey: !!key };
}
export function getProjectView(root: string, project: string) {
  return view(read(root, project));
}
function draft(root: string, project: string, body: unknown): Stored {
  ensure(record(body), "Invalid request.");
  const current = read(root, project);
  if (body.revision !== current.revision) throw new ProjectError("Settings changed. Reload this project before saving.", 409);
  const settings = parseProjectSettings(body.settings);
  if (body.key === undefined && current.key && current.settings.proxy.baseUrl !== settings.proxy.baseUrl) {
    throw new ProjectError("Re-enter or clear the key for the new URL.");
  }
  const key = body.key === undefined ? current.key : field(body.key, "API key", 4096, true);
  ensure(!key || /^[!-~]+$/.test(key), "Invalid API key.");
  return { revision: randomUUID(), settings, key };
}
export function saveProjectView(root: string, project: string, body: unknown): ProjectView {
  const next = draft(root, project, body);
  ensure(!next.settings.proxy.enabled || (next.settings.proxy.model && next.key), "Select a model and enter the CLIProxyAPI client key.");
  const json = JSON.stringify({ ...next, version: 1 });
  ensure(Buffer.byteLength(json) <= MAX_BYTES, "Project settings exceed 192 KiB.");
  const { dir, file } = location(root, project);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  ensure(isPlainDirBelow(root, dir), "Invalid settings directory.");
  const tmp = file + "." + next.revision;
  try {
    writeFileSync(tmp, json, { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    try { unlinkSync(tmp); } catch { /* renamed */ }
  }
  registerLogSecret(next.key);
  return view(next);
}

export async function checkProjectProxy(root: string, project: string, body: unknown, testModel: boolean) {
  const { settings: { proxy }, key } = draft(root, project, body);
  ensure(key, "Enter a CLIProxyAPI client key.");
  ensure(!testModel || proxy.model, "Select a model to test.");
  try {
    const res = await fetch(proxy.baseUrl + (testModel ? "/v1/messages" : "/v1/models"), {
      method: testModel ? "POST" : "GET",
      headers: { authorization: "Bearer " + key, "content-type": "application/json", "anthropic-version": "2023-06-01" },
      body: testModel ? JSON.stringify({ model: proxy.model, max_tokens: 16, messages: [{ role: "user", content: "Reply OK." }] }) : undefined,
      redirect: "error", signal: AbortSignal.timeout(testModel ? 45000 : 12000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new ProjectError(`CLIProxyAPI returned HTTP ${res.status}. Check the URL, client key and model access.`, 502);
    }
    const value: unknown = await res.json();
    if (!record(value)) throw new Error();
    if (testModel) {
      if (value.type !== "message" || !Array.isArray(value.content)) throw new Error();
      return { models: [proxy.model] };
    }
    if (!Array.isArray(value.data)) throw new Error();
    const ids = new Set<string>();
    for (const entry of value.data) {
      if (!record(entry) || typeof entry.id !== "string" || entry.id.includes(key)) continue;
      try { const id = model(entry.id); if (id) ids.add(id); } catch { /* unusable ID */ }
    }
    return { models: [...ids].sort() };
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    throw new ProjectError("No valid response from CLIProxyAPI. Check the server and its API compatibility.", 502);
  }
}

export interface ProjectLaunch {
  proxy?: { baseUrl: string; model: string; key: string };
  extensions: ProjectExtensions;
}
export function projectLaunch(root: string, project: string, profileId?: string | null): ProjectLaunch | undefined {
  const { settings, key, revision } = read(root, project);
  if (!revision) return undefined;
  const id = projectModel(settings, profileId);
  return {
    ...(id ? { proxy: { baseUrl: settings.proxy.baseUrl, model: id, key } } : {}),
    extensions: projectExtensions(settings),
  };
}
export function applyProxyEnv(env: Record<string, string | undefined>, proxy: NonNullable<ProjectLaunch["proxy"]>) {
  for (const key of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ANTHROPIC_CUSTOM_HEADERS"]) delete env[key];
  env.ANTHROPIC_BASE_URL = proxy.baseUrl;
  env.ANTHROPIC_AUTH_TOKEN = proxy.key;
  env.ANTHROPIC_MODEL = proxy.model;
  env.ANTHROPIC_DEFAULT_OPUS_MODEL = proxy.model;
  env.ANTHROPIC_DEFAULT_SONNET_MODEL = proxy.model;
  env.ANTHROPIC_DEFAULT_HAIKU_MODEL = proxy.model;
  env.CLAUDE_CODE_SUBAGENT_MODEL = proxy.model;
  env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY = "1";
}

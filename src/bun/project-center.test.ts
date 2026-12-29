import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyProjectSettings } from "../shared/project-center.ts";
import {
  applyProxyEnv, checkProjectProxy, getProjectView, parseProjectSettings, projectLaunch, proxyBaseUrl, saveProjectView,
} from "./project-center.ts";

const roots: string[] = [];
function setup() {
  const root = mkdtempSync(join(tmpdir(), "agetor-center-"));
  roots.push(root);
  const a = join(root, "first");
  const b = join(root, "second");
  const settings = emptyProjectSettings();
  settings.proxy = { enabled: true, baseUrl: "http://127.0.0.1:8317/v1/", model: "gpt-5.4" };
  settings.agents = [{ profileId: "qa", model: "other/fast", instructions: "Verify" }];
  settings.defaultAgent = "qa";
  settings.servers = [
    { type: "stdio", enabled: true, name: "files", target: "npx", args: ["--test"] },
    { type: "sse", enabled: false, name: "demo", target: "https://example.test/mcp", args: [] },
  ];
  settings.plugins = [{ enabled: true, path: join(a, "plugin") }, { enabled: false, path: join(b, "plugin") }];
  return { root, a, b, edit: { revision: "", settings, key: "only-for-local-tests" } };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

test("project bindings never cross workspaces, profile models take precedence and disabled resources stay out", () => {
  const { root, a, b, edit } = setup();
  const saved = saveProjectView(root, a, edit);
  expect(saved.hasKey).toBe(true);
  expect(JSON.stringify(getProjectView(root, a))).not.toContain(edit.key);
  expect(getProjectView(root, b).settings).toEqual(emptyProjectSettings());
  expect(projectLaunch(root, b, "qa")).toBeUndefined();
  const forQa = projectLaunch(root, a, "qa")!;
  expect(forQa.proxy?.model).toBe("other/fast");
  expect(forQa.extensions.servers.map((s) => s.name)).toEqual(["files"]);
  expect(forQa.extensions.plugins).toEqual([join(a, "plugin")]);
  const proxy = projectLaunch(root, a)!.proxy!;
  expect(proxy.model).toBe("gpt-5.4");
  const env = { ANTHROPIC_API_KEY: "old", CLAUDE_CODE_USE_BEDROCK: "1", KEEP: "yes" };
  applyProxyEnv(env, proxy);
  expect(env).toMatchObject({ ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_MODEL: "gpt-5.4", ANTHROPIC_AUTH_TOKEN: edit.key, KEEP: "yes" });
  expect("ANTHROPIC_API_KEY" in env || "CLAUDE_CODE_USE_BEDROCK" in env).toBe(false);
  if (process.platform !== "win32") {
    const dir = join(root, "project-center");
    expect(statSync(join(dir, readdirSync(dir)[0]!)).mode & 0o777).toBe(0o600);
  }
});

test("edits preserve a write-only key, reject stale writes or endpoint swaps, and allow explicit removal", async () => {
  const { root, a, edit } = setup();
  const saved = saveProjectView(root, a, edit);
  expect(() => saveProjectView(root, a, edit)).toThrow("changed");
  saved.settings.proxy.model = "model-2";
  const updated = saveProjectView(root, a, saved);
  expect(projectLaunch(root, a)?.proxy?.key).toBe(edit.key);
  updated.settings.proxy.baseUrl = "https://elsewhere.test";
  expect(() => saveProjectView(root, a, updated)).toThrow("Re-enter");
  let reason = "";
  try { await checkProjectProxy(root, a, updated, false); } catch (e) { reason = (e as Error).message; }
  expect(reason).toContain("Re-enter");
  updated.settings.proxy.enabled = false;
  expect(saveProjectView(root, a, { ...updated, key: "" }).hasKey).toBe(false);
  expect(projectLaunch(root, a)?.proxy).toBeUndefined();
});

test("validates model IDs, URLs, reserved MCP names, duplicate resources and absolute plugin paths", () => {
  for (const url of ["https://a:b@host.test", "https://host.test/?token=bad", "file:///tmp", "http://host.test", "http://localhost.example.com"]) {
    expect(() => proxyBaseUrl(url)).toThrow();
  }
  expect(proxyBaseUrl("https://proxy.test/api/v1")).toBe("https://proxy.test/api");
  const { edit: { settings: s } } = setup();
  expect(() => parseProjectSettings({ ...s, plugins: [{ path: "relative/", enabled: true }] })).toThrow("absolute");
  expect(() => parseProjectSettings({ ...s, servers: [...s.servers, s.servers[0]] })).toThrow("Duplicate");
  expect(() => parseProjectSettings({ ...s, servers: [{ ...s.servers[0], name: "pipeline" }] })).toThrow("reserved");
  expect(() => parseProjectSettings({ ...s, proxy: { ...s.proxy, model: "--model" } })).toThrow("model");
});

test("native discovery and a model probe use the configured provider, never forward on redirect or reflect a proxy error", async () => {
  const { root, a, edit } = setup();
  const seen: string[] = [];
  let fail = false, redirect = false;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
    const path = new URL(req.url).pathname;
    seen.push(path);
    if (req.headers.get("authorization") !== "Bearer " + edit.key || fail) return new Response(edit.key, { status: 401 });
    if (redirect) return Response.redirect(new URL("/other", req.url), 307);
    if (path === "/v1/models") return Response.json({ data: [{ id: "x" }, { id: "a" }, { id: "x" }, { id: edit.key }, null] });
    const body = await req.json() as { model: string };
    if (path === "/v1/messages" && body.model === "gpt-5.4" && req.method === "POST") {
      return Response.json({ type: "message", content: [{ type: "text", text: "OK" }] });
    }
    return new Response(null, { status: 404 });
  } });
  try {
    edit.settings.proxy.baseUrl = `http://127.0.0.1:${server.port}/v1`;
    expect((await checkProjectProxy(root, a, edit, false)).models).toEqual(["a", "x"]);
    const stored = saveProjectView(root, a, edit);
    expect((await checkProjectProxy(root, a, stored, true)).models).toEqual(["gpt-5.4"]);
    fail = true;
    const failure = await checkProjectProxy(root, a, stored, false).then(() => "", (e: Error) => e.message);
    expect(failure).toContain("401");
    expect(failure).not.toContain(edit.key);
    fail = false; redirect = true;
    expect(await checkProjectProxy(root, a, stored, false).then(() => true, () => false)).toBe(false);
    expect(seen).toEqual(["/v1/models", "/v1/messages", "/v1/models", "/v1/models"]);
  } finally { await server.stop(true); }
});

import { describe, expect, test } from "bun:test";
import { CLIPROXY_TEMPLATE, cliProxyConfig, cliProxyEnvError, cliProxySuggestions } from "./cliproxy.ts";
import { HARNESS_TEMPLATES } from "./types.ts";

describe("CLIProxyAPI with OpenCode", () => {
  test("the template reuses the owner's existing OpenCode config and carries no credentials", () => {
    const template = HARNESS_TEMPLATES.find((t) => t.id === CLIPROXY_TEMPLATE);
    expect(template).toMatchObject({ kind: "opencode", home: null, bin: null, env: {} });
  });

  test("pin the provider and default while retaining nested and versioned model ids", () => {
    expect(JSON.parse(cliProxyConfig("  team-proxy/org/model:1.2-beta  ")!)).toEqual({
      enabled_providers: ["team-proxy"], model: "team-proxy/org/model:1.2-beta",
    });
  });

  test("model discovery suggests unique CLIProxyAPI aliases, custom aliases are still valid", () => {
    const ids = ["cliproxy-west/fast", "other/cliproxy", "cliproxy-west/fast", "cli-proxy/demo",
      "cliproxy/", "cliproxyapi/org/test", "cliproxy/name#variant", "opencode-default"];
    expect(cliProxySuggestions(ids.map((id) => ({ id })))).toEqual([
      "cli-proxy/demo", "cliproxy-west/fast", "cliproxyapi/org/test",
    ]);
    expect(cliProxyEnvError({ AGETOR_CLIPROXY_MODEL: "team/fast" })).toBeNull();
  });

  test("ignore unrelated configs and refuse overwriting an explicit overlay", () => {
    const config = { OPENCODE_CONFIG_CONTENT: '{"model":"another/model"}' };
    expect(cliProxyEnvError(config)).toBeNull();
    expect(cliProxyEnvError({ ...config, AGETOR_CLIPROXY_MODEL: "proxy/x" })).toContain("OPENCODE_CONFIG_CONTENT");
  });

  test("reject missing segments, interpolation, URLs, fragments and control characters", () => {
    for (const id of ["", "model", "p/", "/m", "p//m", "p/{env:KEY}", "p/{file:/tmp/key}",
      "p/model#variant", "p/a\nb", "p/a\0b", "http://localhost:8317/v1", "p/model name"]) {
      expect(cliProxyConfig(id)).toBeNull();
      expect(cliProxyEnvError({ AGETOR_CLIPROXY_MODEL: id })).toContain("provider/model");
    }
  });
});

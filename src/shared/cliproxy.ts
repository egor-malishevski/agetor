/** A CLIProxyAPI harness reuses a configured OpenCode provider. Only the
 * provider id and default model belong to Agetor, never the connection key.
 * OpenCode loads this overlay for discovery and for the harness's server. */
export const CLIPROXY_TEMPLATE = "opencode-cliproxy";

export function cliProxyConfig(id: string): string | null {
  const model = id.trim();
  // Reject config substitutions ({env:...}, {file:...}), credentials in
  // URLs, variant fragments and missing segments. A model can contain '/'.
  if (!/^[\w][\w.-]*\/[\w@][\w@.:+-]*(?:\/[\w@][\w@.:+-]*)*$/.test(model)) return null;
  return JSON.stringify({ enabled_providers: [model.split("/")[0]], model });
}

export function cliProxyEnvError(env: Record<string, string>): string | null {
  if (env.AGETOR_CLIPROXY_MODEL === undefined) return null;
  if (!cliProxyConfig(env.AGETOR_CLIPROXY_MODEL)) return "Enter the OpenCode model ID as provider/model.";
  if (env.OPENCODE_CONFIG_CONTENT !== undefined) {
    return "Remove OPENCODE_CONFIG_CONTENT from Env vars. CLIProxyAPI manages it for this harness.";
  }
  return null;
}

export function cliProxySuggestions(models: readonly { id: string }[]): string[] {
  return [...new Set(models.map((m) => m.id).filter((id) =>
    /^cli[-_]?proxy/i.test(id) && cliProxyConfig(id) !== null,
  ))].sort();
}

/** The desktop gets this view only, never the saved proxy token. */
export interface ProjectAgent {
  profileId: string;
  instructions: string;
  /** Empty inherits the project's default. */
  model: string;
}
export interface ProjectServer {
  name: string;
  enabled: boolean;
  type: "stdio" | "http" | "sse";
  target: string;
  args: string[];
}
export interface ProjectPlugin {
  path: string;
  enabled: boolean;
}
export interface ProjectSettings {
  proxy: { enabled: boolean; baseUrl: string; model: string };
  defaultAgent: string;
  agents: ProjectAgent[];
  servers: ProjectServer[];
  strictMcp: boolean;
  plugins: ProjectPlugin[];
}
export interface ProjectView {
  revision: string;
  hasKey: boolean;
  settings: ProjectSettings;
}
export interface ProjectEdit {
  path: string;
  revision: string;
  settings: ProjectSettings;
  /** Omit to keep the current key. An empty string explicitly clears it. */
  key?: string;
}
export interface ProjectExtensions {
  servers: ProjectServer[];
  strictMcp: boolean;
  plugins: string[];
}

export function emptyProjectSettings(): ProjectSettings {
  return {
    proxy: { enabled: false, baseUrl: "http://127.0.0.1:8317", model: "" },
    defaultAgent: "", agents: [], servers: [], strictMcp: false, plugins: [],
  };
}

export function projectAgent(settings: ProjectSettings, profileId?: string | null) {
  return settings.agents.find((agent) => agent.profileId === profileId);
}

export function projectModel(settings: ProjectSettings, profileId?: string | null) {
  return settings.proxy.enabled ? projectAgent(settings, profileId)?.model || settings.proxy.model : null;
}

export function serverConfig(s: ProjectServer) {
  return s.type === "stdio"
    ? { type: s.type, command: s.target, args: [...s.args] }
    : { type: s.type, url: s.target };
}

export function projectExtensions(settings: ProjectSettings): ProjectExtensions {
  return {
    servers: settings.servers.filter((s) => s.enabled),
    strictMcp: settings.strictMcp,
    plugins: settings.plugins.filter((p) => p.enabled).map((p) => p.path),
  };
}

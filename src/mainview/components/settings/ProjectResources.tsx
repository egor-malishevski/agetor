import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AgentProfile, Harness } from "../../../shared/types.ts";
import type { ProjectServer, ProjectSettings } from "../../../shared/project-center.ts";

interface Props {
  settings: ProjectSettings;
  change: (patch: Partial<ProjectSettings>) => void;
}

function Remove({ label, remove }: { label: string; remove: () => void }) {
  return <Button type="button" className="shrink-0" variant="ghost" size="icon"
    aria-label={`Remove ${label} from project`} onClick={remove}><Trash2 size={15} /></Button>;
}
function replace<T>(items: T[], index: number, patch: Partial<T>) {
  return items.map((item, i) => i === index ? { ...item, ...patch } : item);
}

export function ProjectAgents({ settings, change, profiles, harnesses, error, onAgent }: Props & {
  profiles: AgentProfile[];
  harnesses: Harness[];
  error: string | null;
  onAgent: (id: string | null) => void;
}) {
  const { agents, defaultAgent, proxy } = settings;
  const available = profiles.filter((p) => !agents.some((a) => a.profileId === p.id));
  return <>
    <p className="text-xs text-muted-foreground">Add profiles to customize their instructions for this project. The default is preselected on the board. Other agents remain available.</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Select aria-label="Add agent to project" value="" disabled={!available.length} onChange={(e) => {
          if (e.target.value) change({ agents: [...agents, { profileId: e.target.value, instructions: "", model: "" }] });
        }}>
          <option value="">{available.length ? "Add an existing agent…" : "No more profiles to add"}</option>
          {available.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.harness}</option>)}
        </Select>
      </div>
      <Button type="button" variant="outline" onClick={() => onAgent(null)}><Plus size={14} />New profile</Button>
    </div>
    {agents.length > 0 && <label className="block space-y-1 text-xs">Default agent for new tasks
      <Select value={defaultAgent} onChange={(e) => change({ defaultAgent: e.target.value })}>
        <option value="">Use the board selection</option>
        {agents.map((a) => <option key={a.profileId} value={a.profileId}>{profiles.find((p) => p.id === a.profileId)?.name ?? "Missing profile"}</option>)}
      </Select>
    </label>}
    {agents.map((a, i) => {
      const profile = profiles.find((p) => p.id === a.profileId);
      const harness = harnesses.find((h) => h.id === profile?.harness);
      return <div key={a.profileId} className="space-y-3 rounded-lg border p-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-medium">{profile?.name ?? "Missing profile"}</h3>
            <div className="truncate text-xs text-muted-foreground">{harness?.label ?? profile?.harness} · {profile?.model}</div>
          </div>
          {profile && <Button type="button" variant="ghost" size="sm" onClick={() => onAgent(profile.id)}>Edit global profile</Button>}
          <Remove label={profile?.name ?? "agent"} remove={() => change({
            agents: agents.filter((item) => item !== a), defaultAgent: defaultAgent === a.profileId ? "" : defaultAgent,
          })} />
        </div>
        {(harness?.kind ?? profile?.harness) === "claude-code" && <label className="block space-y-1 text-xs">
          CLIProxyAPI model {proxy.enabled ? "· optional" : "· enable in Models"}
          <Input list="project-proxy-models" value={a.model} disabled={!proxy.enabled} placeholder={proxy.model || "Project default"}
            onChange={(e) => change({ agents: replace(agents, i, { model: e.target.value }) })} />
        </label>}
        <label className="block space-y-1 text-xs">Additional project instructions
          <Textarea rows={3} value={a.instructions} maxLength={12000} placeholder="Include the test command and any failing cases in your handoff."
            onChange={(e) => change({ agents: replace(agents, i, { instructions: e.target.value }) })} />
        </label>
      </div>;
    })}
  </>;
}

export function ProjectServers({ settings, change }: Props) {
  const { servers, strictMcp } = settings;
  function patch(i: number, props: Partial<ProjectServer>) { change({ servers: replace(servers, i, props) }); }
  return <>
    <div className="flex items-center gap-3">
      <h3 className="mr-auto font-medium">MCP servers</h3>
      <Button type="button" size="sm" variant="outline" onClick={() => change({ servers: [
        ...servers, { enabled: true, name: "", type: "stdio", target: "", args: [] },
      ] })}><Plus size={14} />Add server</Button>
    </div>
    <p className="text-xs text-muted-foreground">For Claude Code sessions. Only add trusted servers. Commands run as your user. Keep secrets out of arguments.</p>
    <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-xs">
      Only load these servers and the pipeline tools
      <Switch checked={strictMcp} onCheckedChange={(strictMcp) => change({ strictMcp })} />
    </label>
    {servers.map((s, i) => <div key={i} className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <Input aria-label="Server name" value={s.name} placeholder="Server name" onChange={(e) => patch(i, { name: e.target.value })} />
        <Select aria-label="Transport" value={s.type} onChange={(e) => patch(i, { type: e.target.value as ProjectServer["type"], target: "", args: [] })}>
          <option value="stdio">stdio</option><option value="http">HTTP</option><option value="sse">SSE</option>
        </Select>
        <Switch aria-label="Enable server" checked={s.enabled} onCheckedChange={(enabled) => patch(i, { enabled })} />
        <Remove label={s.name || "server"} remove={() => change({ servers: servers.filter((item) => item !== s) })} />
      </div>
      <label className="block space-y-1 text-xs">{s.type === "stdio" ? "Executable" : "Server URL"}
        <Input value={s.target} placeholder={s.type === "stdio" ? "npx" : "https://example.com/mcp"}
          onChange={(e) => patch(i, { target: e.target.value })} />
      </label>
      {s.type === "stdio" && <label className="block space-y-1 text-xs">Arguments · one per line
        <Textarea className="font-mono text-xs" rows={3} value={s.args.join("\n")} placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/absolute/path"}
          onChange={(e) => patch(i, { args: e.target.value === "" ? [] : e.target.value.split("\n") })} />
      </label>}
    </div>)}
  </>;
}

export function ProjectPlugins({ settings: { plugins }, change }: Props) {
  return <>
    <div className="flex items-center gap-3">
      <h3 className="mr-auto font-medium">Local plugins</h3>
      <Button type="button" variant="outline" size="sm" onClick={() => change({ plugins: [...plugins, { enabled: true, path: "" }] })}>
        <Plus size={14} />Add plugin
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">Load trusted Claude Code plugin directories for this project's sessions. These can run code. Global plugin settings are unchanged.</p>
    {plugins.map((plugin, i) => <div key={i} className="flex items-center gap-2 rounded-lg border p-3">
      <Input value={plugin.path} aria-label="Absolute plugin directory" placeholder="/Users/me/plugins/my-plugin"
        onChange={(e) => change({ plugins: replace(plugins, i, { path: e.target.value }) })} />
      <Switch aria-label="Enable plugin" checked={plugin.enabled}
        onCheckedChange={(enabled) => change({ plugins: replace(plugins, i, { enabled }) })} />
      <Remove label="plugin" remove={() => change({ plugins: plugins.filter((p) => p !== plugin) })} />
    </div>)}
  </>;
}

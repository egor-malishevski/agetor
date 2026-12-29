import { useEffect, useState } from "react";
import { Boxes, Check, Cpu, FolderPlus, Plug, RefreshCw, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAgentProfiles } from "@/lib/agent-profiles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Harness, Project } from "../../../shared/types.ts";
import type { ProjectEdit, ProjectSettings, ProjectView } from "../../../shared/project-center.ts";
import { ProjectAgents, ProjectPlugins, ProjectServers } from "./ProjectResources";

interface Props {
  initialPath?: string;
  harnesses: Harness[];
  onAgent: (id: string | null) => void;
  dirtyRef: { current: boolean };
}
const tabs = [
  ["Models", Cpu], ["Agents", Users], ["MCP", Plug], ["Plugins", Boxes],
] as const;
type Tab = (typeof tabs)[number][0];

export function ProjectCenter({ initialPath, harnesses, onAgent, dirtyRef }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [path, setPath] = useState(initialPath ?? "");
  const [view, setView] = useState<ProjectView | null>(null);
  const [draft, setDraft] = useState<ProjectSettings | null>(null);
  const [key, setKey] = useState<string>();
  const [models, setModels] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("Models");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [reload, setReload] = useState(0);
  const { profiles, error: profileError } = useAgentProfiles();
  const dirty = key !== undefined || (!!draft && JSON.stringify(draft) !== JSON.stringify(view?.settings));
  useEffect(() => {
    dirtyRef.current = dirty;
    return () => { dirtyRef.current = false; };
  }, [dirty, dirtyRef]);
  useEffect(() => {
    let live = true;
    void api.listProjects().then((rows) => {
      if (!live) return;
      setProjects(rows);
      setPath((prior) => rows.find((p) => p.path === prior)?.path ?? rows[0]?.path ?? "");
    }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [reload]);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setView(null); setDraft(null); setKey(undefined); setModels([]); setStatus(""); setError("");
    void api.projectView(path).then((next) => {
      if (live) { setView(next); setDraft(next.settings); }
    }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [path, reload]);

  async function addProject() {
    setBusy("pick"); setError("");
    try {
      const { project } = await api.pickProject();
      if (project) {
        setProjects((rows) => [project, ...rows.filter((p) => p.path !== project.path)]);
        setPath(project.path);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  function change(patch: Partial<ProjectSettings>) {
    setDraft((d) => d && { ...d, ...patch });
    setStatus(""); setError("");
  }
  async function submit(action: "save" | "test" | "models") {
    if (!draft || !view || busy) return;
    const edit: ProjectEdit = { path, revision: view.revision, settings: draft, key };
    setBusy(action); setError(""); setStatus("");
    try {
      if (action === "save") {
        const saved = await api.saveProjectView(edit);
        setKey(undefined); setView(saved); setDraft(saved.settings);
        setStatus("Saved. New sessions will use these settings.");
        window.dispatchEvent(new CustomEvent("agetor-project-saved", { detail: path }));
      } else {
        const result = await api.checkProjectProxy(edit, action);
        if (action === "models") {
          setModels(result.models);
          setStatus(result.models.length ? `${result.models.length} models available` : "The server returned no models.");
        } else setStatus(`${draft.proxy.model} answered the test request.`);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  const proxy = draft?.proxy;
  const counts = [models.length, draft?.agents.length, draft?.servers.filter((s) => s.enabled).length, draft?.plugins.filter((p) => p.enabled).length];
  return <section className="space-y-4 pt-4 text-sm" aria-label="Project Center">
    <div className="sticky top-0 z-10 space-y-3 border-b bg-background pb-2 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Project Center</h2>
        {dirty && <Button type="button" size="sm" variant="ghost" disabled={!!busy}
          onClick={() => { setDraft(view?.settings ?? null); setKey(undefined); setError(""); setStatus(""); setModels([]); }}>Discard</Button>}
        <Button type="button" size="sm" disabled={!dirty || !!busy} onClick={() => void submit("save")}>
          <Check size={14} />{busy === "save" ? "Saving…" : "Save changes"}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Select aria-label="Project" disabled={dirty || !!busy || !projects.length} value={path}
            onChange={(e) => setPath(e.target.value)}>
            {!projects.length && <option value="">Add a project to get started</option>}
            {projects.map((p) => <option key={p.path} value={p.path}>{p.name} · {p.path}</option>)}
          </Select>
        </div>
        <Button size="sm" type="button" variant="outline" disabled={dirty || !!busy} onClick={() => void addProject()}>
          <FolderPlus size={14} /> Add project
        </Button>
      </div>
      {draft && <div className="flex flex-wrap gap-1" role="group" aria-label="Project settings">
        {tabs.map(([label, Icon], i) => <Button type="button" size="sm" key={label} aria-pressed={tab === label}
          onClick={() => setTab(label)} variant={tab === label ? "secondary" : "ghost"}>
          <Icon size={14} /> {label}{!!counts[i] && <span className="text-muted-foreground">{counts[i]}</span>}
        </Button>)}
      </div>}
      {error && <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
        {error}<Button size="sm" variant="outline" type="button" disabled={!!busy || dirty} onClick={() => { setError(""); setReload((r) => r + 1); }}>Reload</Button>
      </div>}
      {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
      {dirty && <p className="text-xs text-muted-foreground">Save or discard changes before switching projects.</p>}
    </div>
    {path && !view && !error && <p className="text-muted-foreground">Loading project…</p>}
    {view && draft && proxy && <fieldset className="min-w-0 space-y-3 pb-3" disabled={!!busy}>
      <datalist id="project-proxy-models">{models.map((m) => <option value={m} key={m} />)}</datalist>
      {tab === "Models" && <>
        <div className="rounded-lg border p-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">CLIProxyAPI</h3>
              <p className="mt-1 text-xs text-muted-foreground">Route this project's Claude Code sessions directly to the proxy. Requires the Claude Code CLI.</p>
            </div>
            <Switch aria-label="Use CLIProxyAPI" checked={proxy.enabled} onCheckedChange={(enabled) => change({ proxy: { ...proxy, enabled } })} />
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">Server URL
              <Input value={proxy.baseUrl} spellCheck={false} onChange={(e) => { setModels([]); change({ proxy: { ...proxy, baseUrl: e.target.value } }); }} />
            </label>
            <label className="space-y-1 text-xs">Client API key
              <Input type="password" autoComplete="new-password" value={key ?? ""} placeholder={key === "" ? "Key will be removed" : view.hasKey ? "Saved · enter to replace" : "Enter client key"}
                onChange={(e) => { setModels([]); setKey(e.target.value || undefined); change({}); }} />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Stored in a private local file outside the repository. Use a client key, never the management key.
            {view.hasKey && <button type="button" className="ml-1 underline" onClick={() => { setKey(key === "" ? undefined : ""); setModels([]); change({}); }}>{key === "" ? "Keep saved key" : "Clear saved key"}</button>}
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <label className="min-w-36 flex-1 space-y-1 text-xs">Default model
              <Input list="project-proxy-models" value={proxy.model} placeholder="Choose or enter a model ID" spellCheck={false}
                onChange={(e) => change({ proxy: { ...proxy, model: e.target.value } })} />
            </label>
            <Button type="button" variant="outline" onClick={() => void submit("models")}><RefreshCw size={14} />{busy === "models" ? "Loading…" : "Load models"}</Button>
            <Button type="button" variant="outline" disabled={!proxy.model.trim()} onClick={() => void submit("test")}>{busy === "test" ? "Testing…" : "Test model"}</Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Test model sends one short request and can use quota. Enable the switch and save to route tasks.</p>
        </div>
        {models.length > 0 && <div className="max-h-60 divide-y overflow-y-auto rounded-lg border">
          {models.map((id) => <button key={id} type="button" aria-pressed={proxy.model === id}
            onClick={() => change({ proxy: { ...proxy, model: id } })}
            className={cn("flex w-full items-center gap-2 break-all px-3 py-2 text-left font-mono text-xs hover:bg-accent", proxy.model === id && "bg-secondary")}>
            {id}{proxy.model === id && <Check className="ml-auto shrink-0" size={14} />}
          </button>)}
        </div>}
      </>}
      {tab === "Agents" && <ProjectAgents settings={draft} change={change} harnesses={harnesses}
        profiles={profiles} error={profileError} onAgent={onAgent} />}
      {tab === "MCP" && <ProjectServers settings={draft} change={change} />}
      {tab === "Plugins" && <ProjectPlugins settings={draft} change={change} />}
      <p className="text-xs text-muted-foreground">Multi-repository tasks use the first project. Existing sessions keep their launch settings.</p>
    </fieldset>}
  </section>;
}

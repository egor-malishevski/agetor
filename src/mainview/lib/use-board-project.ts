import { useEffect, useRef, useState } from "react";
import type { ProjectView } from "../../shared/project-center.ts";
import { api } from "./api";
import type { TaskLaunch } from "./use-task-launch";

/** A late response from another repository must never select an agent here. */
export function useBoardProject(path: string, launch: TaskLaunch) {
  const [result, setResult] = useState<{ path: string; view: ProjectView }>();
  const [refresh, setRefresh] = useState(0);
  const applied = useRef<{ path: string; revision: string; id: string | null } | undefined>(undefined);
  useEffect(() => {
    if (!path) { setResult(undefined); return; }
    let live = true;
    const onSaved = (event: Event) => {
      if ((event as CustomEvent<string>).detail === path) setRefresh((n) => n + 1);
    };
    window.addEventListener("agetor-project-saved", onSaved);
    void api.projectView(path).then((view) => {
      if (live) setResult({ path, view });
    }).catch(() => { if (live) setResult(undefined); });
    return () => { live = false; window.removeEventListener("agetor-project-saved", onSaved); };
  }, [path, refresh]);

  const view = result?.path === path ? result.view : undefined;
  const { agentProfileId, profiles, profilesLoaded, pipelineId, setAgentProfileId } = launch;
  const defaultId = profiles.find((p) => p.id === view?.settings.defaultAgent)?.id ?? null;
  useEffect(() => {
    const prev = applied.current;
    if (prev && prev.path !== path) {
      if (prev.id && agentProfileId === prev.id) setAgentProfileId(null);
      applied.current = undefined;
    }
    if (!view || !profilesLoaded || (prev?.path === path && prev.revision === view.revision)) return;
    const canApply = !pipelineId && (!agentProfileId || agentProfileId === prev?.id);
    if (canApply) setAgentProfileId(defaultId);
    applied.current = { path, revision: view.revision, id: canApply ? defaultId : null };
  }, [path, view, profilesLoaded, pipelineId, agentProfileId, defaultId, setAgentProfileId]);
  return { settings: view?.settings, defaultId };
}

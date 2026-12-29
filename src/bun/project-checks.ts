import { isAbsolute, join, resolve } from "node:path";
import { repositoriesForTask, type RepoSetShape } from "../shared/multi-repo.ts";
import { PROJECT_CHECK_BUDGET_MS } from "../shared/pipeline.ts";
import { coreSpawn } from "./core-spawn.ts";
import { readTextNoFollow } from "./no-follow.ts";

interface Command {
  name: string;
  argv: string[];
  timeoutSeconds: number;
}

export interface ProjectCheck extends Command {
  cwd: string;
  repository: string;
}

const INVALID = "Invalid project-checks.json. Check the version, absolute project paths and command lists.";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCommand(value: unknown): Command {
  if (!record(value)) throw new Error(INVALID);
  const { name, argv, timeoutSeconds = 120 } = value;
  if (
    typeof name !== "string" || !name.trim() || name.length > 80 || /[\x00-\x1f]/.test(name)
    || !Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== "string" || a.includes("\0"))
    || !argv[0].trim()
    || typeof timeoutSeconds !== "number" || !Number.isInteger(timeoutSeconds)
    || timeoutSeconds < 1 || timeoutSeconds > PROJECT_CHECK_BUDGET_MS / 1000
  ) throw new Error(INVALID);
  return { name: name.trim(), argv, timeoutSeconds };
}

// Only the owner's local settings define commands. Never take argv from
// the request, an agent handoff or a config file in the checkout.
export function projectChecksFor(dataDir: string, task: RepoSetShape): ProjectCheck[] {
  let text: string;
  try {
    text = readTextNoFollow(join(dataDir, "project-checks.json"), { maxBytes: 64 * 1024 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Cannot read project-checks.json. Use a regular file up to 64 KiB.");
  }

  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    // JSON parser diagnostics can include private command arguments.
    throw new Error(INVALID);
  }
  if (!record(config) || config.version !== 1 || !record(config.projects)) throw new Error(INVALID);
  const projects = new Map<string, Command[]>();
  for (const [path, commands] of Object.entries(config.projects)) {
    if (
      !isAbsolute(path) || path.includes("\0") || projects.has(resolve(path))
      || !Array.isArray(commands) || !commands.length || commands.length > 12
    ) throw new Error(INVALID);
    projects.set(resolve(path), commands.map(parseCommand));
  }

  const checks: ProjectCheck[] = [];
  for (const repo of repositoriesForTask(task)) {
    if (!repo.path) continue;
    const commands = projects.get(resolve(repo.path));
    if (!commands) continue;
    const cwd = task.isolation === "none" ? repo.path : repo.worktreePath;
    if (!cwd || !isAbsolute(cwd)) throw new Error("Project checks require the task's working directory.");
    for (const command of commands) checks.push({ ...command, cwd, repository: repo.name });
  }
  return checks;
}

function checkEnvironment(): Record<string, string> {
  const env: Record<string, string> = { CI: "1", GIT_TERMINAL_PROMPT: "0" };
  for (const key of ["PATH", "HOME", "USER", "LANG", "TMPDIR", "TMP", "TEMP", "USERPROFILE", "SystemRoot", "PATHEXT"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

/** Run in selection order, stop at the first failure and expose no command
 * arguments or process output through the review API. */
export async function runProjectChecks(checks: ProjectCheck[], signal: AbortSignal): Promise<string | null> {
  const deadline = performance.now() + PROJECT_CHECK_BUDGET_MS;
  for (const check of checks) {
    if (signal.aborted) return "Project checks cancelled.";
    const label = `Project check “${check.name}” (${check.repository})`;
    const remaining = deadline - performance.now();
    if (remaining <= 0) return "Project checks exceeded the total time limit.";
    const detached = process.platform !== "win32";
    let proc: ReturnType<typeof coreSpawn>;
    try {
      proc = coreSpawn(check.argv, {
        cwd: check.cwd, env: checkEnvironment(), detached,
        stdin: "ignore", stdout: "ignore", stderr: "ignore",
      }, { gitHelper: false });
    } catch {
      return `${label} could not start. Check the executable and working directory.`;
    }

    const stop = () => {
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      if (detached && proc.pid > 0) {
        try {
          process.kill(-proc.pid, "SIGKILL");
          return;
        } catch { /* fall back to the immediate child */ }
      }
      try { proc.kill("SIGKILL"); } catch { /* already exited */ }
    };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, Math.min(remaining, check.timeoutSeconds * 1000));
    signal.addEventListener("abort", stop, { once: true });
    try {
      const code = await proc.exited;
      if (signal.aborted) return "Project checks cancelled.";
      if (timedOut) return `${label} timed out.`;
      if (proc.signalCode) return `${label} stopped (${proc.signalCode}).`;
      if (code !== 0) return `${label} failed (exit ${code}).`;
    } catch {
      return `${label} could not complete.`;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
  }
  return null;
}

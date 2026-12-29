import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RepoSetShape } from "../shared/multi-repo.ts";
import { projectChecksFor, runProjectChecks } from "./project-checks.ts";

let dir: string;
let config: string;
let task: RepoSetShape;
const command = { name: "Suite", argv: ["bun", "test"] };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agetor-checks-"));
  config = join(dir, "project-checks.json");
  task = {
    workdir: join(dir, "source"), isolation: "worktree", branch: "review", branchSource: "created",
    worktreePath: dir, baseRef: null,
  };
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function configure(projects: Record<string, unknown>) {
  writeFileSync(config, JSON.stringify({ version: 1, projects }));
}

test("no profile or a different project leaves final approval unchanged", () => {
  expect(projectChecksFor(dir, task)).toEqual([]);
  configure({ [dir]: [command] });
  expect(projectChecksFor(dir, task)).toEqual([]);
});

test("reject malformed settings, aliases and invalid command arguments without disclosing their contents", () => {
  writeFileSync(config, '{"private-argument"');
  expect(() => projectChecksFor(dir, task)).toThrow("Invalid project-checks.json");
  writeFileSync(config, '{"version": 2, "projects": {}}');
  expect(() => projectChecksFor(dir, task)).toThrow("Invalid");
  for (const invalid of [
    [], [null], [{ ...command, name: " " }], [{ ...command, argv: "run tests" }],
    [{ ...command, argv: [null] }], [{ ...command, argv: ["bun", "\0"] }],
    [{ ...command, timeoutSeconds: 0 }], [{ ...command, timeoutSeconds: 601 }],
  ]) {
    configure({ [task.workdir]: invalid });
    expect(() => projectChecksFor(dir, task)).toThrow("Invalid");
  }
  configure({ relative: [command] });
  expect(() => projectChecksFor(dir, task)).toThrow("Invalid");
  configure({ [dir]: [command], [dir + "/."]: [command] });
  expect(() => projectChecksFor(dir, task)).toThrow("Invalid");
  writeFileSync(config, " ".repeat(65537));
  expect(() => projectChecksFor(dir, task)).toThrow("Cannot read");
});

test.skipIf(process.platform === "win32")("refuse a symlinked configuration", () => {
  writeFileSync(join(dir, "other"), '{"version": 1, "projects": {}}');
  symlinkSync(join(dir, "other"), config);
  expect(() => projectChecksFor(dir, task)).toThrow("Cannot read");
});

test("match by project, preserve repository order and never substitute an isolated checkout", () => {
  const sources = [join(dir, "web"), join(dir, "api")];
  const repositories = sources.map((path, i) => ({
    path, name: "repo" + i, worktreePath: join(dir, "checkout" + i),
    branch: "feature", branchSource: "created" as const, baseRef: null, checkoutBranch: null, prUrl: null,
  }));
  configure({ [sources[1]!]: [command], [sources[0]!]: [command, { ...command, name: "Lint" }] });
  const multi = { ...task, multiRepo: true, repositories };
  expect(projectChecksFor(dir, multi).map((c) => [c.cwd, c.name])).toEqual([
    [join(dir, "checkout0"), "Suite"], [join(dir, "checkout0"), "Lint"], [join(dir, "checkout1"), "Suite"],
  ]);
  configure({ [task.workdir]: [command] });
  expect(() => projectChecksFor(dir, { ...task, worktreePath: null })).toThrow("working directory");
  expect(projectChecksFor(dir, { ...task, isolation: "none", worktreePath: null })[0]!.cwd).toBe(task.workdir);
});

test("pass arguments literally, use the task checkout and stop on first failure", async () => {
  const argument = "literal $(touch surprise) *";
  configure({ [task.workdir]: [
    { name: "First", argv: [process.execPath, "-e", 'require("fs").writeFileSync("result", process.argv.at(-1))', argument] },
    { name: "Second", argv: [process.execPath, "-e", "process.exit(9)"] },
    { name: "Third", argv: [process.execPath, "-e", 'require("fs").writeFileSync("late", "late")'] },
  ] });
  const error = await runProjectChecks(projectChecksFor(dir, task), new AbortController().signal);
  expect(error).toContain("Second");
  expect(error).toContain("exit 9");
  expect(readFileSync(join(dir, "result"), "utf8")).toBe(argument);
  expect(existsSync(join(dir, "surprise"))).toBe(false);
  expect(existsSync(join(dir, "late"))).toBe(false);
});

test("a missing executable and a timeout both deny approval", async () => {
  configure({ [task.workdir]: [{ name: "Missing", argv: [join(dir, "missing")] }] });
  const signal = new AbortController().signal;
  expect(await runProjectChecks(projectChecksFor(dir, task), signal)).toContain("could not start");
  configure({ [task.workdir]: [{ name: "Slow", argv: [process.execPath, "-e", "setTimeout(() => {}, 20000)"], timeoutSeconds: 1 }] });
  expect(await runProjectChecks(projectChecksFor(dir, task), signal)).toContain("timed out");
});

import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyProjectSettings } from "../../../shared/project-center.ts";
import { ProjectAgents, ProjectPlugins, ProjectServers } from "./ProjectResources";

test("the project center keeps orphaned profiles removable and includes the active project resources", () => {
  const settings = emptyProjectSettings();
  settings.agents = [{ profileId: "gone", model: "dev/model", instructions: "Review project A" }];
  settings.plugins = [{ path: "/plugins/one", enabled: true }];
  settings.servers = [{ name: "docs", enabled: false, type: "http", target: "https://docs.test/", args: [] }];
  const props = { settings, change: () => {} };
  const agents = renderToStaticMarkup(<ProjectAgents {...props} profiles={[]} harnesses={[]} onAgent={() => {}} error={null} />);
  expect(agents).toContain("Missing profile");
  expect(agents).toContain("Remove agent from project");
  expect(agents).toContain("Review project A");
  const servers = renderToStaticMarkup(<ProjectServers {...props} />);
  expect(servers).toContain("https://docs.test/");
  expect(servers).toContain('aria-checked="false"');
  const plugins = renderToStaticMarkup(<ProjectPlugins {...props} />);
  expect(plugins).toContain("/plugins/one");
  expect(plugins).toContain('aria-checked="true"');
});

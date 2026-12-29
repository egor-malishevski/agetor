import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CliProxyField } from "./CliProxyField.tsx";

test("the CLIProxyAPI editor supports manual IDs before discovery and asks for no API key", () => {
  const html = renderToStaticMarkup(
    <CliProxyField value="cliproxy-example/fast" disabled={false} customHome={false} onChange={() => {}} />,
  );
  expect(html).toContain('value="cliproxy-example/fast"');
  expect(html).toContain("Keep your API key in OpenCode");
  expect(html).not.toContain('type="password"');
});

test("a custom OpenCode home requires its own provider and respects busy state", () => {
  const html = renderToStaticMarkup(
    <CliProxyField value="" disabled customHome onChange={() => {}} />,
  );
  expect(html).toContain("this OpenCode home");
  expect(html).toContain("disabled");
  expect(html).not.toContain("Detected CLIProxyAPI models");
});

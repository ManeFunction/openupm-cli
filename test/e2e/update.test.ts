import { describe, expect, it, vi } from "vitest";
import { ResultCodes } from "../../src/cli/result-codes.js";
import { DomainName } from "../../src/domain/domain-name.js";
import type { UnityProjectManifest } from "../../src/domain/project-manifest.js";
import { openupmRegistryUrl } from "../../src/domain/registry-url.js";
import { SemanticVersion } from "../../src/domain/semantic-version.js";
import { getProjectManifest } from "./check/project-manifest.js";
import { runOpenupm } from "./run.js";
import { prepareHomeDirectory } from "./setup/directories.js";
import { prepareUnityProject } from "./setup/project.js";

describe("update packages", () => {
  vi.setConfig({ testTimeout: 30000 });

  const unitask = DomainName.parse("com.cysharp.unitask");

  async function run(args: string[], version = "2.3.0") {
    const manifest: UnityProjectManifest = {
      dependencies: { [unitask]: SemanticVersion.parse(version) },
      scopedRegistries: [
        { name: "openupm", url: openupmRegistryUrl, scopes: [unitask] },
      ],
    };
    const homeDir = await prepareHomeDirectory();
    const projectDir = await prepareUnityProject(homeDir, { manifest });
    const output = await runOpenupm(projectDir, args);
    const updated = await getProjectManifest(projectDir);
    return { output, manifest, updated };
  }

  it("should update to newest patch", async () => {
    const { output, manifest, updated } = await run(["update"]);

    expect(output.code).toEqual(ResultCodes.Ok);
    expect(updated).toEqual({
      ...manifest,
      dependencies: { [unitask]: "2.3.3" },
    });
    expect(output.stdErr.join("")).toContain(
      `updated ${unitask} 2.3.0 => 2.3.3`
    );
  });

  it.each([
    { args: ["upgrade"] },
    { args: ["upgrade", unitask] },
    { args: ["upgrade", "--preview", unitask] },
  ])("should go past patch versions with $args", async ({ args }) => {
    const { output, updated } = await run(args);

    expect(output.code).toEqual(ResultCodes.Ok);
    expect(updated.dependencies[unitask]).not.toMatch(/^2\.3\./);
  });

  it("should fail for package that is not installed", async () => {
    const { output, manifest, updated } = await run([
      "update",
      "com.unknown.package",
    ]);

    expect(output.code).toEqual(ResultCodes.Error);
    expect(updated).toEqual(manifest);
  });

  it("should not accept package reference with version", async () => {
    const { output } = await run(["update", `${unitask}@2.3.3`]);
    expect(output.code).toEqual(ResultCodes.Error);
  });
});

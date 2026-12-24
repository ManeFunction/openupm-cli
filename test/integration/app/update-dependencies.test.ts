import nock from "nock";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnresolvedDependenciesError } from "../../../src/app/add-dependencies.js";
import {
  PackageNotUpdatableError,
  updateDependenciesUsing,
} from "../../../src/app/update-dependencies.js";
import { PackumentNotFoundError } from "../../../src/domain/common-errors.js";
import { DomainName } from "../../../src/domain/domain-name.js";
import { makeEditorVersion } from "../../../src/domain/editor-version.js";
import { noopLogger, noopWarnLog } from "../../../src/domain/logging.js";
import type { UnityProjectManifest } from "../../../src/domain/project-manifest.js";
import { unityRegistryUrl } from "../../../src/domain/registry-url.js";
import type { UpdateMode } from "../../../src/domain/version-updates.js";
import { getRegistryPackumentUsing } from "../../../src/io/registry.js";
import { fetchCheckUrlExists } from "../../../src/io/www.js";
import { buildPackument } from "../../common/data-packument.js";
import {
  otherRegistry,
  otherRegistryUrl,
  someRegistry,
  someRegistryUrl,
} from "../../common/data-registry.js";
import { mockUnityDocPages } from "../docs.mock.js";
import { MockFs } from "../fs.mock.js";
import { mockRegistryPackuments } from "../registry.mock.js";

describe("update dependencies", () => {
  const projectDir = "/users/some-user/projects/SomeProject";
  const editorVersion = makeEditorVersion(2022, 2, 1, "f", 2);

  const versioned = (name: string, ...versions: string[]) =>
    buildPackument(name, (packument) =>
      versions.forEach((it) => packument.addVersion(it))
    );

  beforeEach(() => {
    mockUnityDocPages([]);
    mockRegistryPackuments(unityRegistryUrl, []);
    mockRegistryPackuments(otherRegistryUrl, [
      versioned("com.shared.package", "1.0.0", "1.0.5"),
    ]);
    mockRegistryPackuments(someRegistryUrl, [
      versioned("com.some.package", "1.0.0", "1.0.1", "1.1.0", "2.0.0-pre.1"),
      versioned("com.pre.package", "2.0.0-pre.1", "2.0.0-pre.2", "2.0.1-pre.1"),
      versioned("com.shared.package", "1.0.0", "1.0.9"),
      versioned("com.dep.package", "1.0.0"),
      buildPackument("com.parent.package", (packument) =>
        packument
          .addVersion("1.0.0")
          .addVersion("1.0.1", (version) =>
            version
              .addDependency("com.dep.package", "1.0.0")
              .addDependency("com.shared.package", "1.0.0")
          )
      ),
      buildPackument("com.editor.package", (packument) =>
        packument
          .addVersion("1.0.0")
          .addVersion("1.0.1", (version) => version.set("unity", "2022.2"))
          .addVersion("1.0.2", (version) => version.set("unity", "2023.1"))
      ),
      buildPackument("com.broken.package", (packument) =>
        packument
          .addVersion("1.0.0")
          .addVersion("1.0.1", (version) =>
            version.addDependency("com.unknown.package", "1.0.0")
          )
      ),
    ]);
  });

  afterEach(() => {
    nock.cleanAll();
  });

  function makeManifest(
    dependencies: Record<string, string>,
    scopes: { some?: string[]; other?: string[] } = {}
  ): UnityProjectManifest {
    return {
      dependencies,
      scopedRegistries: [
        {
          name: "some",
          // Unity accepts trailing slashes
          url: `${someRegistryUrl}/`,
          scopes: scopes.some ?? Object.keys(dependencies),
        },
        { name: "other", url: otherRegistryUrl, scopes: scopes.other ?? [] },
      ].filter((it) => it.scopes.length > 0),
    } as unknown as UnityProjectManifest;
  }

  async function update(
    manifest: UnityProjectManifest,
    options: {
      names?: string[];
      mode?: UpdateMode;
      force?: boolean;
      embedded?: Record<string, string>;
    } = {}
  ) {
    const mockFs = MockFs.makeEmpty().putUnityProject({
      projectDirectory: projectDir,
      manifest,
    });
    const embedded = options.embedded ?? {};
    for (const [directory, name] of Object.entries(embedded))
      mockFs.putText(
        path.join(projectDir, "Packages", directory, "package.json"),
        JSON.stringify({ name })
      );

    const run = updateDependenciesUsing(
      mockFs.read,
      mockFs.write,
      async () => Object.keys(embedded),
      getRegistryPackumentUsing(noopLogger),
      fetchCheckUrlExists,
      noopLogger,
      noopWarnLog,
      projectDir,
      editorVersion,
      [someRegistry],
      [],
      options.force ?? false,
      options.mode ?? "patch",
      (options.names ?? []).map((it) => DomainName.parse(it))
    );
    const getManifest = () => mockFs.tryGetUnityProject(projectDir)!;
    return { run, getManifest };
  }

  it.each<[UpdateMode, string, string]>([
    ["patch", "1.0.1", "2.0.0-pre.2"],
    ["stable", "1.1.0", "2.0.0-pre.2"],
    ["preview", "2.0.0-pre.1", "2.0.1-pre.1"],
  ])("should update all packages in %s mode", async (mode, some, pre) => {
    const { run, getManifest } = await update(
      makeManifest({
        "com.some.package": "1.0.0",
        "com.pre.package": "2.0.0-pre.1",
      }),
      { mode }
    );

    await run;

    expect(getManifest().dependencies).toEqual({
      "com.some.package": some,
      "com.pre.package": pre,
    });
  });

  it("should only update specified packages", async () => {
    const { run, getManifest } = await update(
      makeManifest({
        "com.some.package": "1.0.0",
        "com.pre.package": "2.0.0-pre.1",
      }),
      { names: ["com.some.package"] }
    );

    expect(await run).toEqual({
      "com.some.package": {
        type: "updated",
        fromVersion: "1.0.0",
        toVersion: "1.0.1",
      },
    });
    expect(getManifest().dependencies).toEqual({
      "com.some.package": "1.0.1",
      "com.pre.package": "2.0.0-pre.1",
    });
  });

  const notUpdatable = [
    {
      reason: "notAVersion",
      manifest: makeManifest({
        "com.some.package": "https://github.com/some/package.git",
      }),
    },
    {
      reason: "otherSource",
      manifest: makeManifest({ "com.some.package": "1.0.0" }, { some: [] }),
    },
    {
      reason: "otherSource",
      manifest: makeManifest(
        { "com.some.package": "1.0.0" },
        { some: ["com"], other: ["com.some"] }
      ),
    },
    {
      reason: "embedded",
      manifest: makeManifest({ "com.some.package": "1.0.0" }),
      embedded: { MyFork: "com.some.package" },
    },
  ];

  it.each(notUpdatable)(
    "should skip package when updating all ($reason)",
    async ({ manifest, embedded }) => {
      const { run, getManifest } = await update(manifest, {
        embedded: embedded ?? {},
      });

      expect(await run).toEqual({});
      expect(getManifest()).toEqual(manifest);
    }
  );

  it.each([
    ...notUpdatable,
    { reason: "notInstalled", manifest: makeManifest({}), embedded: undefined },
  ])(
    "should fail for specified package ($reason)",
    async ({ reason, manifest, embedded }) => {
      const { run } = await update(manifest, {
        names: ["com.some.package"],
        embedded: embedded ?? {},
      });

      await expect(run).rejects.toBeInstanceOf(PackageNotUpdatableError);
      await expect(run).rejects.toMatchObject({ reason });
    }
  );

  it("should be atomic if a specified package fails", async () => {
    const manifest = makeManifest({
      "com.some.package": "1.0.0",
      "com.broken.package": "1.0.0",
    });
    const { run, getManifest } = await update(manifest, {
      names: ["com.some.package", "com.broken.package"],
    });

    await expect(run).rejects.toBeInstanceOf(UnresolvedDependenciesError);
    expect(getManifest()).toEqual(manifest);
  });

  it("should skip broken and missing packages when updating all", async () => {
    const { run, getManifest } = await update(
      makeManifest({
        "com.broken.package": "1.0.0",
        "com.missing.package": "1.0.0",
        "com.some.package": "1.0.0",
      })
    );

    expect(await run).toMatchObject({
      "com.broken.package": { type: "unresolved" },
      "com.missing.package": { type: "notFound" },
      "com.some.package": { type: "updated" },
    });
    expect(getManifest().dependencies).toEqual({
      "com.broken.package": "1.0.0",
      "com.missing.package": "1.0.0",
      "com.some.package": "1.0.1",
    });
  });

  it("should fail if specified package is missing in registry", async () => {
    const { run } = await update(
      makeManifest({ "com.missing.package": "1.0.0" }),
      { names: ["com.missing.package"] }
    );
    await expect(run).rejects.toBeInstanceOf(PackumentNotFoundError);
  });

  it("should pick newest version compatible with editor", async () => {
    const { run, getManifest } = await update(
      makeManifest({ "com.editor.package": "1.0.0" })
    );
    await run;
    expect(getManifest().dependencies).toEqual({
      "com.editor.package": "1.0.1",
    });
  });

  it("should report when only incompatible versions remain", async () => {
    const { run } = await update(
      makeManifest({ "com.editor.package": "1.0.1" })
    );
    expect(await run).toEqual({
      "com.editor.package": {
        type: "incompatible",
        version: "1.0.1",
        newestVersion: "1.0.2",
      },
    });
  });

  it("should ignore editor version with force", async () => {
    const { run, getManifest } = await update(
      makeManifest({ "com.editor.package": "1.0.0" }),
      { force: true }
    );
    await run;
    expect(getManifest().dependencies).toEqual({
      "com.editor.package": "1.0.2",
    });
  });

  it("should add scopes for new indirect dependencies, but keep the source of existing ones", async () => {
    const { run, getManifest } = await update(
      makeManifest(
        { "com.parent.package": "1.0.0", "com.shared.package": "1.0.0" },
        { some: ["com.parent.package"], other: ["com.shared"] }
      )
    );
    await run;

    const { dependencies, scopedRegistries } = getManifest();
    expect(dependencies).toEqual({
      "com.parent.package": "1.0.1",
      "com.shared.package": "1.0.0",
    });
    expect(
      Object.fromEntries(scopedRegistries!.map((it) => [it.name, it.scopes]))
    ).toEqual({
      some: ["com.dep.package", "com.parent.package"],
      other: ["com.shared"],
    });
  });

  it("should not add redundant scopes", async () => {
    const manifest = makeManifest(
      { "com.parent.package": "1.0.0" },
      { some: ["com"] }
    );
    const { run, getManifest } = await update(manifest);
    await run;
    expect(getManifest().scopedRegistries).toEqual(manifest.scopedRegistries);
  });

  it("should prefer registry of the package over other given registries", async () => {
    const mockFs = MockFs.makeEmpty().putUnityProject({
      projectDirectory: projectDir,
      manifest: makeManifest(
        { "com.shared.package": "1.0.0" },
        { some: [], other: ["com.shared"] }
      ),
    });
    await updateDependenciesUsing(
      mockFs.read,
      mockFs.write,
      async () => [],
      getRegistryPackumentUsing(noopLogger),
      fetchCheckUrlExists,
      noopLogger,
      noopWarnLog,
      projectDir,
      editorVersion,
      [someRegistry, otherRegistry],
      [],
      false,
      "patch",
      []
    );
    expect(mockFs.tryGetUnityProject(projectDir)!.dependencies).toEqual({
      "com.shared.package": "1.0.5",
    });
  });
});

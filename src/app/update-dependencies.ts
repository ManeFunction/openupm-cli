import path from "node:path";
import { CustomError } from "ts-custom-error";
import { PackumentNotFoundError } from "../domain/common-errors.js";
import type { DomainName } from "../domain/domain-name.js";
import {
  compareEditorVersion,
  type ReleaseVersion,
} from "../domain/editor-version.js";
import type { DebugLog, WarnLog } from "../domain/logging.js";
import { tryGetTargetEditorVersionFor } from "../domain/package-manifest.js";
import { makePackageSpec } from "../domain/package-spec.js";
import type {
  UnityPackument,
  UnityPackumentVersion,
} from "../domain/packument.js";
import {
  hasDependency,
  manifestPathFor,
  type UnityProjectManifest,
} from "../domain/project-manifest.js";
import { recordKeys } from "../domain/record-utils.js";
import type { Registry } from "../domain/registry.js";
import { tryFindRegistryForPackage } from "../domain/scoped-registry.js";
import { SemanticVersion } from "../domain/semantic-version.js";
import { removeTrailingSlash } from "../domain/string-utils.js";
import {
  findUpdateVersions,
  type UpdateMode,
} from "../domain/version-updates.js";
import { isZod } from "../domain/zod-utils.js";
import type {
  GetDirectoriesIn,
  ReadTextFile,
  WriteTextFile,
} from "../io/fs.js";
import type { GetRegistryPackument } from "../io/registry.js";
import type { CheckUrlExists } from "../io/www.js";
import {
  addDependenciesToManifestUsing,
  UnresolvedDependenciesError,
} from "./add-dependencies.js";
import { loadProjectManifestUsing } from "./get-dependencies.js";
import { saveProjectManifestUsing } from "./write-dependencies.js";

/**
 * Reasons why an installed package can not be updated.
 *  - notInstalled: It is not a direct dependency.
 *  - notAVersion: It is installed from a git, http or file url.
 *  - embedded: Its source is inside the projects `Packages` directory. Unity
 *    ignores the version in the manifest for these.
 *  - otherSource: Unity resolves it from a different registry.
 */
export type NotUpdatableReason =
  | "notInstalled"
  | "notAVersion"
  | "embedded"
  | "otherSource";

/**
 * Error for when an explicitly requested package can not be updated.
 */
export class PackageNotUpdatableError extends CustomError {
  constructor(
    /**
     * The name of the package.
     */
    public readonly packageName: DomainName,
    /**
     * Why the package can not be updated.
     */
    public readonly reason: NotUpdatableReason
  ) {
    super();
  }
}

/**
 * The result of updating a single package.
 *  - updated: The package was changed to a newer version.
 *  - upToDate: There is no newer version.
 *  - incompatible: There are newer versions, but none that is compatible with
 *    the projects editor.
 *  - notFound: The registry does not have the package.
 *  - unresolved: Dependencies of the newer version could not be resolved.
 */
export type UpdateResult = Readonly<
  | {
      type: "updated";
      fromVersion: SemanticVersion;
      toVersion: SemanticVersion;
    }
  | { type: "upToDate"; version: SemanticVersion }
  | {
      type: "incompatible";
      version: SemanticVersion;
      newestVersion: SemanticVersion;
    }
  | { type: "notFound"; version: SemanticVersion }
  | {
      type: "unresolved";
      version: SemanticVersion;
      newestVersion: SemanticVersion;
    }
>;

type UpdateTarget = Readonly<{
  name: DomainName;
  version: SemanticVersion;
  registry: Registry;
}>;

/**
 * Gets the names of all packages which are embedded in a project. The name of
 * an embedded packages directory is irrelevant, only its manifest counts.
 */
async function loadEmbeddedPackageNames(
  readTextFile: ReadTextFile,
  getDirectoriesIn: GetDirectoriesIn,
  debugLog: DebugLog,
  projectDirectory: string
): Promise<ReadonlySet<string>> {
  const packagesDirectory = path.dirname(manifestPathFor(projectDirectory));
  const directories = await getDirectoriesIn(packagesDirectory);

  const names = new Set<string>();
  for (const directory of directories) {
    const content = await readTextFile(
      path.join(packagesDirectory, directory, "package.json")
    );
    if (content === null) continue;
    try {
      names.add(JSON.parse(content).name);
    } catch {
      await debugLog(`Embedded package "${directory}" is malformed.`);
    }
  }
  return names;
}

function isCompatible(
  packumentVersion: UnityPackumentVersion,
  editorVersion: ReleaseVersion
): boolean {
  try {
    const target = tryGetTargetEditorVersionFor(packumentVersion);
    return target === null || compareEditorVersion(editorVersion, target) >= 0;
  } catch {
    // The target editor is malformed, so compatibility can not be confirmed
    return false;
  }
}

/**
 * Decides whether an update should add a scope for a package. Packages which
 * Unity can already resolve keep their current source.
 */
function needsScope(
  manifest: UnityProjectManifest,
  packageName: DomainName
): boolean {
  return (
    !hasDependency(manifest, packageName) &&
    tryFindRegistryForPackage(manifest.scopedRegistries ?? [], packageName) ===
      null
  );
}

/**
 * Atomically updates direct dependencies in a project manifest. Only packages
 * which Unity resolves from one of the given registries are updated.
 * @param readTextFile IO function for reading text files.
 * @param writeTextFile IO function for writing text files.
 * @param getDirectoriesIn IO function for listing directories.
 * @param fetchPackument IO function for fetching remote packuments.
 * @param checkUrlExists IO function for checking whether a URL exists.
 * @param debugLog IO function for printing debug logs.
 * @param warnLog IO function for printing user-facing warnings.
 * @param projectDirectory The projects root directory.
 * @param editorVersion The projects editor version. If set to null then
 * compatibility will not be checked.
 * @param registries The registries whose packages should be updated.
 * @param upstream Extra registries which are only used to resolve indirect
 * dependencies.
 * @param force Whether to ignore editor compatibility and unresolved
 * dependencies.
 * @param mode How far packages may be updated.
 * @param packageNames The packages to update. If empty then all packages from
 * the given registries are updated.
 * @returns The results by package.
 * @throws {PackageNotUpdatableError} If one of the specified packages can not
 * be updated.
 */
export async function updateDependenciesUsing(
  readTextFile: ReadTextFile,
  writeTextFile: WriteTextFile,
  getDirectoriesIn: GetDirectoriesIn,
  fetchPackument: GetRegistryPackument,
  checkUrlExists: CheckUrlExists,
  debugLog: DebugLog,
  warnLog: WarnLog,
  projectDirectory: string,
  editorVersion: ReleaseVersion | null,
  registries: ReadonlyArray<Registry>,
  upstream: ReadonlyArray<Registry>,
  force: boolean,
  mode: UpdateMode,
  packageNames: ReadonlyArray<DomainName>
): Promise<Readonly<Record<DomainName, UpdateResult>>> {
  // The same packages show up repeatedly while resolving dependencies
  const packumentCache = new Map<string, Promise<UnityPackument | null>>();
  const fetchCached: GetRegistryPackument = (registry, name) => {
    const key = `${registry.url}/${name}`;
    const packument = packumentCache.get(key) ?? fetchPackument(registry, name);
    packumentCache.set(key, packument);
    return packument;
  };

  let manifest = await loadProjectManifestUsing(
    readTextFile,
    debugLog,
    projectDirectory
  );
  const embeddedPackages = await loadEmbeddedPackageNames(
    readTextFile,
    getDirectoriesIn,
    debugLog,
    projectDirectory
  );

  function toTarget(name: DomainName): UpdateTarget | NotUpdatableReason {
    if (!hasDependency(manifest, name)) return "notInstalled";
    const version = manifest.dependencies[name];
    if (!isZod(version, SemanticVersion)) return "notAVersion";
    if (embeddedPackages.has(name)) return "embedded";

    const scopedRegistry = tryFindRegistryForPackage(
      manifest.scopedRegistries ?? [],
      name
    );
    if (scopedRegistry === null) return "otherSource";
    const url = removeTrailingSlash(scopedRegistry.url);
    const registry = registries.find((it) => it.url === url);
    if (registry === undefined) return "otherSource";
    return { name, version, registry };
  }

  const updateAll = packageNames.length === 0;
  const targets = Array.of<UpdateTarget>();
  for (const name of new Set(
    updateAll ? recordKeys(manifest.dependencies ?? {}) : packageNames
  )) {
    const target = toTarget(name);
    if (typeof target !== "string") targets.push(target);
    else if (!updateAll) throw new PackageNotUpdatableError(name, target);
    else await debugLog(`skip: ${name} (${target})`);
  }

  async function updateSingle({
    name,
    version,
    registry,
  }: UpdateTarget): Promise<UpdateResult> {
    const packument = await fetchCached(registry, name);
    if (packument === null) {
      if (!updateAll) throw new PackumentNotFoundError(name);
      return { type: "notFound", version };
    }

    const candidates = findUpdateVersions(
      recordKeys(packument.versions).filter((it) => isZod(it, SemanticVersion)),
      version,
      mode
    );
    const newestVersion = candidates[0];
    if (newestVersion === undefined) return { type: "upToDate", version };

    const toVersion = candidates.find(
      (it) =>
        force ||
        editorVersion === null ||
        isCompatible(packument.versions[it]!, editorVersion)
    );
    if (toVersion === undefined)
      return { type: "incompatible", version, newestVersion };

    // The packages own registry has priority, since that is where Unity will
    // get it from.
    const sources = [
      registry,
      ...registries.filter((it) => it !== registry),
      ...upstream,
    ];
    try {
      [manifest] = await addDependenciesToManifestUsing(
        fetchCached,
        checkUrlExists,
        debugLog,
        warnLog,
        editorVersion,
        sources,
        force,
        false,
        needsScope,
        manifest,
        [makePackageSpec(name, toVersion)]
      );
    } catch (error) {
      // One broken package should not block updates for all the others
      if (updateAll && error instanceof UnresolvedDependenciesError)
        return { type: "unresolved", version, newestVersion: toVersion };
      throw error;
    }
    return { type: "updated", fromVersion: version, toVersion };
  }

  const results: Record<DomainName, UpdateResult> = {};
  for (const target of targets)
    results[target.name] = await updateSingle(target);

  await saveProjectManifestUsing(
    readTextFile,
    writeTextFile,
    projectDirectory,
    manifest
  );

  return results;
}

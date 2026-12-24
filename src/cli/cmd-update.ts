import { Argument, Command, Option } from "@commander-js/extra-typings";
import { determineEditorVersionUsing } from "../app/determine-editor-version.js";
import { loadRegistryAuthUsing } from "../app/get-registry-auth.js";
import {
  updateDependenciesUsing,
  type UpdateResult,
} from "../app/update-dependencies.js";
import type { DomainName } from "../domain/domain-name.js";
import type { DebugLog, WarnLog } from "../domain/logging.js";
import { makePackageSpec } from "../domain/package-spec.js";
import { recordEntries } from "../domain/record-utils.js";
import { unityRegistry } from "../domain/registry.js";
import {
  openupmRegistryUrl,
  type RegistryUrl,
} from "../domain/registry-url.js";
import { getHomePathFromEnv } from "../domain/special-paths.js";
import { getUserUpmConfigPathFor } from "../domain/upm-config.js";
import type { UpdateMode } from "../domain/version-updates.js";
import type {
  GetDirectoriesIn,
  ReadTextFile,
  WriteTextFile,
} from "../io/fs.js";
import type { GetRegistryPackument } from "../io/registry.js";
import type { CheckUrlExists } from "../io/www.js";
import { eachValue } from "./cli-parsing.js";
import { withErrorLogger } from "./error-logging.js";
import type { Logger } from "./logger.js";
import { primaryRegistriesUrlOpt } from "./opt-registry.js";
import { systemUserOpt } from "./opt-system-user.js";
import { upstreamOpt } from "./opt-upstream.js";
import { workDirOpt } from "./opt-wd.js";
import { mustBeDomainName } from "./validators.js";

const packageNamesArg = new Argument(
  "[pkg...]",
  "Names of the packages to update. Updates all if omitted"
).argParser(eachValue(mustBeDomainName));

const forceOpt = new Option(
  "-f, --force",
  "update even if missing deps or editor version is not qualified"
).default(false);

const previewOpt = new Option("--preview", "include preview versions").default(
  false
);

type UpdateOptions = Readonly<{
  registry?: RegistryUrl[] | undefined;
  chdir: string;
  systemUser: boolean;
  upstream: boolean;
  force: boolean;
}>;

function logResult(
  log: Logger,
  packageName: DomainName,
  result: UpdateResult
): void {
  switch (result.type) {
    case "updated":
      return log.notice(
        "",
        `updated ${packageName} ${result.fromVersion} => ${result.toVersion}`
      );
    case "upToDate":
      return log.notice(
        "",
        `up to date ${makePackageSpec(packageName, result.version)}`
      );
    case "incompatible":
      return log.warn(
        "",
        `skipped ${makePackageSpec(packageName, result.version)}, ${
          result.newestVersion
        } is not compatible with the projects editor version`
      );
    case "notFound":
      return log.warn(
        "",
        `skipped ${makePackageSpec(
          packageName,
          result.version
        )}, it was not found in its registry`
      );
    case "unresolved":
      return log.warn(
        "",
        `skipped ${makePackageSpec(packageName, result.version)}, ${
          result.newestVersion
        } has unresolved dependencies`
      );
  }
}

function makeUpdateAction(
  checkUrlExists: CheckUrlExists,
  fetchPackument: GetRegistryPackument,
  readTextFile: ReadTextFile,
  writeTextFile: WriteTextFile,
  getDirectoriesIn: GetDirectoriesIn,
  log: Logger,
  debugLog: DebugLog
) {
  const warnLog: WarnLog = async (message) => log.warn("", message);

  return async (
    packageNames: ReadonlyArray<DomainName>,
    options: UpdateOptions,
    mode: UpdateMode
  ): Promise<void> => {
    const editorVersion = await determineEditorVersionUsing(
      readTextFile,
      debugLog,
      options.chdir
    );
    if (typeof editorVersion === "string")
      log.warn(
        "editor.version",
        `${editorVersion} is unknown, the editor version check is disabled`
      );

    const upmConfigPath = getUserUpmConfigPathFor(
      process.env,
      getHomePathFromEnv(process.env),
      options.systemUser
    );
    const registries = await Promise.all(
      (options.registry ?? [openupmRegistryUrl]).map((it) =>
        loadRegistryAuthUsing(readTextFile, debugLog, upmConfigPath, it)
      )
    );

    const results = recordEntries(
      await updateDependenciesUsing(
        readTextFile,
        writeTextFile,
        getDirectoriesIn,
        fetchPackument,
        checkUrlExists,
        debugLog,
        warnLog,
        options.chdir,
        typeof editorVersion === "string" ? null : editorVersion,
        registries,
        options.upstream ? [unityRegistry] : [],
        options.force,
        mode,
        packageNames
      )
    );

    results.forEach(([name, result]) => logResult(log, name, result));

    if (results.length === 0)
      log.notice(
        "",
        `no packages from ${registries.map((it) => it.url).join(", ")} found`
      );
    if (results.some(([, result]) => result.type === "updated"))
      log.notice("", "please open Unity project to apply changes.");
  };
}

/**
 * Makes the `openupm update` cli command with the given dependencies.
 * @param dependencies IO functions and loggers, in the order that
 * {@link makeUpdateAction} expects them.
 * @returns The command.
 */
export function makeUpdateCmd(
  ...dependencies: Parameters<typeof makeUpdateAction>
) {
  const [, , , , , log] = dependencies;
  const update = makeUpdateAction(...dependencies);

  return new Command("update")
    .addArgument(packageNamesArg)
    .addOption(forceOpt)
    .addOption(primaryRegistriesUrlOpt)
    .addOption(workDirOpt)
    .addOption(systemUserOpt)
    .addOption(upstreamOpt)
    .summary("update packages to their newest patch version")
    .description(
      `Update installed packages to the newest patch version. Never changes the major or minor version.
openupm update
openupm update com.some.package com.other.package`
    )
    .action(
      withErrorLogger(log, (packageNames, options) =>
        update(packageNames, options, "patch")
      )
    );
}

/**
 * Makes the `openupm upgrade` cli command with the given dependencies.
 * @param dependencies IO functions and loggers, in the order that
 * {@link makeUpdateAction} expects them.
 * @returns The command.
 */
export function makeUpgradeCmd(
  ...dependencies: Parameters<typeof makeUpdateAction>
) {
  const [, , , , , log] = dependencies;
  const update = makeUpdateAction(...dependencies);

  return new Command("upgrade")
    .addArgument(packageNamesArg)
    .addOption(previewOpt)
    .addOption(forceOpt)
    .addOption(primaryRegistriesUrlOpt)
    .addOption(workDirOpt)
    .addOption(systemUserOpt)
    .addOption(upstreamOpt)
    .summary("upgrade packages to their latest version")
    .description(
      `Upgrade installed packages to the latest version, including new major versions.
openupm upgrade
openupm upgrade --preview
openupm upgrade com.some.package com.other.package`
    )
    .action(
      withErrorLogger(log, (packageNames, options) =>
        update(packageNames, options, options.preview ? "preview" : "stable")
      )
    );
}

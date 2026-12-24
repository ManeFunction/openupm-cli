import semver from "semver/preload.js";
import {
  compareVersions,
  isStable,
  type SemanticVersion,
} from "./semantic-version.js";

/**
 * Determines how far a package may be updated.
 *  - patch: Only to versions with the same major and minor version.
 *  - stable: To any newer stable version.
 *  - preview: To any newer version, including pre-releases.
 */
export type UpdateMode = "patch" | "stable" | "preview";

/**
 * Checks if two versions only differ in their pre-release part, such as
 * `1.0.0-preview.1` and `1.0.0-preview.2`.
 */
function isSameRelease(a: SemanticVersion, b: SemanticVersion): boolean {
  return (
    semver.major(a) === semver.major(b) &&
    semver.minor(a) === semver.minor(b) &&
    semver.patch(a) === semver.patch(b)
  );
}

function isSameMinor(a: SemanticVersion, b: SemanticVersion): boolean {
  return (
    semver.major(a) === semver.major(b) && semver.minor(a) === semver.minor(b)
  );
}

/**
 * Finds all versions to which a package may be updated. Never includes
 * versions that are lower than the current one.
 *
 * A package which is currently on a pre-release may always move to newer
 * pre-releases of that same version, so `1.0.0-preview.1` can become
 * `1.0.0-preview.2` in every mode, but `1.0.1-preview.1` only in the preview
 * mode.
 * @param availableVersions All published versions of the package.
 * @param currentVersion The currently installed version.
 * @param mode How far the package may be updated.
 * @returns The versions, from newest to oldest.
 */
export function findUpdateVersions(
  availableVersions: ReadonlyArray<SemanticVersion>,
  currentVersion: SemanticVersion,
  mode: UpdateMode
): ReadonlyArray<SemanticVersion> {
  function isAllowed(version: SemanticVersion): boolean {
    if (compareVersions(version, currentVersion) <= 0) return false;
    if (mode === "preview") return true;
    // Newer than the current version but the same release, means that the
    // current version is a pre-release.
    if (isSameRelease(version, currentVersion)) return true;
    if (!isStable(version)) return false;
    return mode === "stable" || isSameMinor(version, currentVersion);
  }

  return availableVersions
    .filter(isAllowed)
    .sort((a, b) => compareVersions(b, a));
}

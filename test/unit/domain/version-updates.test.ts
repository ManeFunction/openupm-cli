import { describe, expect, it } from "vitest";
import { SemanticVersion } from "../../../src/domain/semantic-version.js";
import {
  findUpdateVersions,
  type UpdateMode,
} from "../../../src/domain/version-updates.js";

describe("version updates", () => {
  const available = [
    "1.0.0",
    "1.0.10",
    "1.0.9",
    "1.0.11-preview.1",
    "1.1.0",
    "2.0.0-preview.1",
    "2.0.0-preview.2",
    "2.0.0-preview.10",
    "2.0.1-preview.1",
    "3.0.0-preview.1",
  ].map((it) => SemanticVersion.parse(it));

  function newest(current: string, mode: UpdateMode, versions = available) {
    return findUpdateVersions(
      versions,
      SemanticVersion.parse(current),
      mode
    )[0];
  }

  it.each<[string, UpdateMode, string | undefined]>([
    // Stable
    ["1.0.0", "patch", "1.0.10"],
    ["1.0.10", "patch", undefined],
    ["1.0.0", "stable", "1.1.0"],
    ["1.1.0", "stable", undefined],
    ["1.0.0", "preview", "3.0.0-preview.1"],
    // On a preview
    ["2.0.0-preview.1", "patch", "2.0.0-preview.10"],
    ["2.0.0-preview.1", "stable", "2.0.0-preview.10"],
    ["2.0.0-preview.1", "preview", "3.0.0-preview.1"],
    ["2.0.0-preview.10", "patch", undefined],
    // Never downgrade to an older stable
    ["2.0.0-preview.10", "stable", undefined],
    ["9.0.0", "preview", undefined],
  ])("should update %s in %s mode to %s", (current, mode, expected) => {
    expect(newest(current, mode)).toEqual(expected);
  });

  it("should prefer the stable release over its previews", () => {
    const versions = [...available, SemanticVersion.parse("2.0.0")];
    expect(newest("2.0.0-preview.1", "patch", versions)).toEqual("2.0.0");
  });

  it("should prefer newer stable patch over previews", () => {
    const versions = [...available, SemanticVersion.parse("2.0.3")];
    expect(newest("2.0.0-preview.1", "patch", versions)).toEqual("2.0.3");
  });
});

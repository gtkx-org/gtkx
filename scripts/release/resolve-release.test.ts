import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const SCRIPT = join(import.meta.dirname, "resolve-release.ts");
const REPOSITORY = "gtkx-org/gtkx";
const RELEASE_CHANGELOG = "# 1.1.0 (2026-12-01)\n\n- A change\n\n## 1.0.0 (2026-11-01)\n";

const git = (cwd: string, ...args: string[]): string =>
    execFileSync(
        "git",
        ["-c", "user.name=GTKX", "-c", "user.email=hello@gtkx.dev", "-c", "commit.gpgSign=false", ...args],
        { cwd, encoding: "utf8" },
    ).trim();

const commit = (cwd: string, version: string, changelog: string): string => {
    mkdirSync(join(cwd, "packages/create-gtkx"), { recursive: true });
    writeFileSync(
        join(cwd, "packages/create-gtkx/package.json"),
        `${JSON.stringify({ name: "create-gtkx", version })}\n`,
    );
    writeFileSync(join(cwd, "CHANGELOG.md"), changelog);
    git(cwd, "add", "--all");
    git(cwd, "commit", "--quiet", "--allow-empty", "--message", version);

    return git(cwd, "rev-parse", "HEAD");
};

const initRepository = (cwd: string): string => {
    git(cwd, "init", "--quiet");

    return commit(cwd, "1.0.0", "# 1.0.0 (2026-11-01)\n");
};

const releasePull = (sha: string): object => ({
    merged_at: "2026-12-01T00:00:00Z",
    merge_commit_sha: sha,
    base: { ref: "main" },
    head: { ref: "release/next", repo: { full_name: REPOSITORY } },
});

const resolve = (cwd: string, sha: string, pulls: object[], releases: object[] = []): string => {
    writeFileSync(join(cwd, "pulls.json"), JSON.stringify([pulls]));
    writeFileSync(join(cwd, "releases.json"), JSON.stringify([releases]));

    return execFileSync(
        process.execPath,
        [SCRIPT, "--sha", sha, "--repository", REPOSITORY, "--pulls", "pulls.json", "--releases", "releases.json"],
        { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
};

test("an ordinary commit is not released", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    const previous = initRepository(directory.path);
    const sha = commit(directory.path, "1.0.0", "# 1.0.0 (2026-11-01)\n");

    expect(resolve(directory.path, sha, [releasePull(previous)])).toBe("version=1.0.0\nstate=unprepared\n");
});

test("a release commit merged from release/next is tagged", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.1.0", RELEASE_CHANGELOG);

    expect(resolve(directory.path, sha, [releasePull(sha)])).toBe("version=1.1.0\nstate=missing\n");
});

test("a release commit without a merged release pull request fails", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.1.0", RELEASE_CHANGELOG);

    expect(() => resolve(directory.path, sha, [])).toThrow();
});

test("a merged release pull request that does not change the version fails", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.0.0", "# 1.0.0 (2026-11-01)\n");

    expect(() => resolve(directory.path, sha, [releasePull(sha)])).toThrow();
});

test("a release commit without a changelog entry for its version fails", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.1.0", "# 1.0.0 (2026-11-01)\n");

    expect(() => resolve(directory.path, sha, [releasePull(sha)])).toThrow();
});

test("a release with a draft is dispatched again", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.1.0", RELEASE_CHANGELOG);

    expect(resolve(directory.path, sha, [releasePull(sha)], [{ tag_name: "v1.1.0", draft: true }])).toBe(
        "version=1.1.0\nstate=draft\n",
    );
});

test("an already published release is left alone", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-resolve-release-"));
    initRepository(directory.path);
    const sha = commit(directory.path, "1.1.0", RELEASE_CHANGELOG);

    expect(resolve(directory.path, sha, [releasePull(sha)], [{ tag_name: "v1.1.0", draft: false }])).toBe(
        "version=1.1.0\nstate=published\n",
    );
});

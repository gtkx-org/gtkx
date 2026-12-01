import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

type PullRequest = {
    merged_at: string | null;
    merge_commit_sha: string | null;
    base: { ref: string };
    head: { ref: string; repo: { full_name: string } | null };
};

type Release = { tag_name: string; draft: boolean };

const { values } = parseArgs({
    options: {
        sha: { type: "string" },
        repository: { type: "string" },
        pulls: { type: "string" },
        releases: { type: "string" },
    },
});
const { sha, repository, pulls, releases } = values;

if (sha === undefined || repository === undefined || pulls === undefined || releases === undefined) {
    throw new Error(
        "Usage: resolve-release.ts --sha <commit> --repository <owner/name> --pulls <file> --releases <file>",
    );
}

const readPages = <T>(path: string): T[] => (JSON.parse(readFileSync(path, "utf8")) as T[][]).flat();

const show = (revision: string, path: string): string =>
    execFileSync("git", ["show", `${revision}:${path}`], { encoding: "utf8" });

const versionAt = (revision: string): string =>
    (JSON.parse(show(revision, "packages/create-gtkx/package.json")) as { version: string }).version;

const version = versionAt(sha);
const changesVersion = version !== versionAt(`${sha}^`);
const mergesReleasePullRequest = readPages<PullRequest>(pulls).some(
    (pull) =>
        pull.merged_at !== null &&
        pull.merge_commit_sha === sha &&
        pull.base.ref === "main" &&
        pull.head.ref === "release/next" &&
        pull.head.repo?.full_name === repository,
);

if (changesVersion !== mergesReleasePullRequest) {
    throw new Error(
        changesVersion
            ? `${sha} changes the version to ${version} but is not the merge of a release/next pull request`
            : `${sha} merges release/next without changing the version`,
    );
}

const hasChangelogEntry = (): boolean =>
    show(sha, "CHANGELOG.md")
        .split("\n")
        .some((line) => /^##? (\S+)/.exec(line)?.[1] === version);

const releaseState = (): string => {
    if (!changesVersion) {
        return "unprepared";
    }

    if (!hasChangelogEntry()) {
        throw new Error(`CHANGELOG.md has no entry for ${version}`);
    }

    const release = readPages<Release>(releases).find(({ tag_name }) => tag_name === `v${version}`);

    if (release === undefined) {
        return "missing";
    }

    return release.draft ? "draft" : "published";
};

console.log(`version=${version}\nstate=${releaseState()}`);

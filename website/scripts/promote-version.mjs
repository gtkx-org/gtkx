import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { syncReferenceOutputs } from "./reference-outputs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const website = join(here, "..");
const manifestPath = join(website, "versions.json");
const staging = join(website, ".promote-version");
const SECTIONS = ["guide", "tutorial", "reference"];
const AUTHORED_SECTIONS = ["guide", "tutorial"];
const LINK_PATTERN = /\]\((\/[^)\s]*)\)/g;
const SOURCE_LINK_PATTERN = /(https:\/\/github\.com\/gtkx-org\/gtkx\/(?:tree|blob))\/main(?=[/#)])/g;

const readManifest = () => JSON.parse(readFileSync(manifestPath, "utf8"));

const versionDirectory = (prefix) => join(website, prefix.replace(/^\//, ""));

const requireSingle = (versions, status) => {
    const matches = versions.filter((version) => version.status === status);

    if (matches.length !== 1) {
        throw new Error(`versions.json must declare exactly one ${status} version, found ${matches.length}.`);
    }

    return matches[0];
};

const isSectionPath = (rest) =>
    SECTIONS.some(
        (section) => rest === `/${section}` || rest.startsWith(`/${section}/`) || rest.startsWith(`/${section}#`),
    );

const createRewriter = (moves) => {
    const ordered = moves.toSorted((left, right) => right.from.length - left.from.length);

    return (target) => {
        for (const move of ordered) {
            const owned = move.from === "" || target === move.from || target.startsWith(`${move.from}/`);
            const rest = target.slice(move.from.length);

            if (owned && isSectionPath(rest)) {
                return `${move.to}${rest}`;
            }
        }

        return target;
    };
};

const SKIPPED_DIRECTORIES = new Set(["node_modules", "reference"]);

const markdownFiles = (directory) => {
    if (!existsSync(directory)) {
        return [];
    }

    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);

        if (entry.isDirectory()) {
            return entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name) ? [] : markdownFiles(path);
        }

        return entry.name.endsWith(".md") ? [path] : [];
    });
};

const referenceReadmes = () =>
    readdirSync(join(website, ".vitepress"), { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => join(website, ".vitepress", entry.name));

const rewriteLinks = (rewrite) => {
    let changed = 0;

    for (const file of [...markdownFiles(website), ...referenceReadmes()]) {
        const source = readFileSync(file, "utf8");
        const updated = source.replaceAll(LINK_PATTERN, (match, target) => {
            const rewritten = rewrite(target);

            return rewritten === target ? match : `](${rewritten})`;
        });

        if (updated !== source) {
            writeFileSync(file, updated);
            changed += 1;
        }
    }

    return changed;
};

const pinSourceLinks = (directory, ref) => {
    let changed = 0;

    for (const file of AUTHORED_SECTIONS.flatMap((section) => markdownFiles(join(directory, section)))) {
        const source = readFileSync(file, "utf8");
        const updated = source.replaceAll(SOURCE_LINK_PATTERN, `$1/${ref}`);

        if (updated !== source) {
            writeFileSync(file, updated);
            changed += 1;
        }
    }

    return changed;
};

const stageSections = (version) => {
    const from = versionDirectory(version.prefix);
    const to = join(staging, version.status);
    mkdirSync(to, { recursive: true });

    for (const section of SECTIONS) {
        const source = join(from, section);

        if (existsSync(source) && statSync(source).isDirectory()) {
            renameSync(source, join(to, section));
        }
    }
};

const unstageSections = (version, prefix) => {
    const from = join(staging, version.status);
    const to = versionDirectory(prefix);
    mkdirSync(to, { recursive: true });

    for (const section of SECTIONS) {
        const source = join(from, section);

        if (existsSync(source)) {
            renameSync(source, join(to, section));
        }
    }
};

const pruneEmptyDirectory = (prefix) => {
    const directory = versionDirectory(prefix);

    if (prefix !== "" && existsSync(directory) && readdirSync(directory).length === 0) {
        rmSync(directory, { recursive: true });
    }
};

const { values } = parseArgs({
    options: {
        to: { type: "string" },
        "examples-ref": { type: "string" },
    },
});

if (values.to === undefined || !/^\/[A-Za-z0-9][A-Za-z0-9.-]*$/.test(values.to)) {
    throw new Error("Pass --to with the prefix the outgoing release moves to, for example --to /v1.");
}

if (values["examples-ref"] === undefined || values["examples-ref"].trim() === "") {
    throw new Error("Pass --examples-ref with the git ref the promoted release's examples live on.");
}

const manifest = readManifest();
const outgoing = requireSingle(manifest.versions, "current");

if (outgoing.prefix !== "") {
    throw new Error(`The current version must be served without a prefix, found "${outgoing.prefix}".`);
}

if (outgoing.reference.source !== "tag") {
    throw new Error(`Pin GTKX ${outgoing.id} to its release tag before promoting over it.`);
}

const incoming = requireSingle(manifest.versions, "prerelease");

if (incoming.reference.source !== "worktree") {
    throw new Error(`GTKX ${incoming.id} must build its reference from the working tree to become current.`);
}

const retired = manifest.versions.filter((version) => version.status === "old");

if (retired.length > 0) {
    const prefixes = retired.map((version) => version.prefix).join(", ");

    throw new Error(`Retire the old version served at ${prefixes} before promoting another release.`);
}

if (
    manifest.versions.some(
        (version) =>
            version.prefix === values.to || (version !== outgoing && (version.aliases ?? []).includes(values.to)),
    )
) {
    throw new Error(`versions.json already declares the prefix ${values.to}.`);
}

if ([...SECTIONS, "contributing", "blog", "assets", "fonts"].includes(values.to.slice(1))) {
    throw new Error(`${values.to} collides with a documentation section; choose another prefix.`);
}

if (existsSync(versionDirectory(values.to))) {
    throw new Error(`${versionDirectory(values.to)} already exists; move it aside first.`);
}

if (existsSync(staging)) {
    throw new Error(`${staging} is left over from an interrupted run; reset the working tree before retrying.`);
}

const prefixes = manifest.versions.flatMap((version) => [version.prefix, ...(version.aliases ?? [])]);

if (new Set(prefixes).size !== prefixes.length) {
    throw new Error("Documentation prefixes and aliases must be unique before promotion.");
}

for (const prefix of prefixes) {
    if ([...SECTIONS, "contributing", "blog", "assets", "fonts"].includes(prefix.slice(1))) {
        throw new Error(`Documentation prefix or alias collides with a site directory: ${prefix}`);
    }

    if (prefix !== "" && !/^\/[A-Za-z0-9][A-Za-z0-9.-]*$/.test(prefix)) {
        throw new Error(`Invalid documentation prefix or alias: ${prefix}`);
    }
}

if (incoming.prefix === "") {
    throw new Error("The prerelease must have a nonempty prefix to retain after promotion.");
}

const moves = [
    { from: outgoing.prefix, to: values.to },
    { from: incoming.prefix, to: "" },
];

stageSections(outgoing);
stageSections(incoming);
unstageSections(outgoing, values.to);
unstageSections(incoming, "");
pruneEmptyDirectory(incoming.prefix);

const changed = rewriteLinks(createRewriter(moves));
const pinned = pinSourceLinks(website, values["examples-ref"]);

outgoing.aliases = (outgoing.aliases ?? []).filter((alias) => alias !== values.to);
outgoing.prefix = values.to;
outgoing.status = "old";
incoming.aliases = [...(incoming.aliases ?? []), incoming.prefix];
incoming.prefix = "";
incoming.status = "current";
incoming.label = "";

incoming.examplesRef = values["examples-ref"];

const others = manifest.versions.filter((version) => version !== incoming && version !== outgoing);

manifest.versions = [incoming, outgoing, ...others];

writeFileSync(manifestPath, `${JSON.stringify(manifest, undefined, 4)}\n`);
syncReferenceOutputs(manifest.versions);
rmSync(staging, { force: true, recursive: true });

console.log(`Promoted the prerelease to the site root and moved GTKX ${outgoing.id} to ${values.to}.`);
console.log(`Rewrote documentation links in ${changed} files.`);
console.log(`Pinned source links on main to ${values["examples-ref"]} in ${pinned} files.`);
console.log("Regenerate the API references, then rebuild the site.");

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const figuresDir = dirname(fileURLToPath(import.meta.url));
const websiteDir = dirname(figuresDir);
const repositoryDir = dirname(websiteDir);
const appDir = join(repositoryDir, "tutorial");
const snapshotsDir = join(figuresDir, "tutorial");
const scratchDir = join(figuresDir, "out-tsc", "snapshot-catalogs");
const isWrite = process.argv.includes("--write");

const UNSHOWN_FILES = new Set([
    ".claude/settings.json",
    ".gitignore",
    ".mcp.json",
    "LICENSE",
    "README.md",
    "assets/screenshot-editor.png",
    "assets/screenshot.png",
    "package-lock.json",
    "po/POTFILES.in",
    "po/dev.gtkx.Notes.pot",
    "po/fr.po",
    "src/gtkx-env.d.ts",
    "src/index.tsx",
    "tsconfig.json",
]);

// The capture imports every chapter's app into one process, where a GObject type registers only
// once, so later chapters import these modules from the chapter that introduces them.
const SHARED_MODULES = new Map([["src/editor/note-link-provider.ts", "note-links"]]);

// The chapters show the next release, and tutorial/ takes these files once it moves to that release.
const UNRELEASED_FILES = new Set(["src/editor/note-link-provider.ts"]);

const tutorialChapters = (): string[] => {
    const versioning = readFileSync(join(websiteDir, ".vitepress", "versioning.ts"), "utf8");
    const items = /const tutorialGroups: DocumentationGroup\[\] = \[([\s\S]*?)\];/.exec(versioning)?.[1];
    const chapters = [...(items ?? "").matchAll(/path: "tutorial\/([^"]+)"/g)].map((match) => match[1] ?? "");
    if (chapters.length === 0) {
        throw new Error("Found no tutorial chapters in website/.vitepress/versioning.ts");
    }

    return chapters.filter((chapter) => existsSync(join(snapshotsDir, chapter)));
};

const chapters = tutorialChapters();
const problems: string[] = [];

const asSnapshot = (file: string, snapshot: string): string => {
    const text = readFileSync(join(appDir, file), "utf8");
    if (file.includes("/fixtures/") || !/\.(tsx?|json)$/.test(file)) {
        return text;
    }

    return execFileSync(join(repositoryDir, "node_modules", ".bin", "oxfmt"), ["--stdin-filepath", snapshot], {
        input: text,
        encoding: "utf8",
    });
};

const importPath = (from: string, to: string): string => {
    const path = relative(dirname(from), to).replace(/\.tsx?$/, ".js");

    return path.startsWith(".") ? path : `./${path}`;
};

const withAppImports = (chapter: string, file: string, text: string): string =>
    [...SHARED_MODULES]
        .filter(([, owner]) => owner !== chapter)
        .reduce(
            (result, [module, owner]) =>
                result.replaceAll(
                    `"${importPath(join(chapter, file), join(owner, module))}"`,
                    `"${importPath(file, module)}"`,
                ),
            text,
        );

const checkSources = (): void => {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: appDir, encoding: "utf8" })
        .split("\0")
        .filter((file) => file !== "" && !UNSHOWN_FILES.has(file) && !UNRELEASED_FILES.has(file));
    for (const file of files) {
        const chapter = chapters.findLast((candidate) => existsSync(join(snapshotsDir, candidate, file)));
        if (chapter === undefined) {
            problems.push(`tutorial/${file} is in no chapter snapshot; add it to one or to UNSHOWN_FILES`);
            continue;
        }
        const snapshot = join(snapshotsDir, chapter, file);
        if (withAppImports(chapter, file, readFileSync(snapshot, "utf8")) !== asSnapshot(file, snapshot)) {
            problems.push(`figures/tutorial/${chapter}/${file} differs from tutorial/${file}`);
        }
    }
};

const withoutCreationDate = (catalog: string): string => catalog.replace(/^"POT-Creation-Date: .*\\n"\n/m, "");

const extractCatalogs = (chapter: string, domain: string): string => {
    const projectDir = join(scratchDir, chapter);
    rmSync(projectDir, { recursive: true, force: true });
    mkdirSync(projectDir, { recursive: true });
    for (const dir of ["src", "data", "po"]) {
        cpSync(join(snapshotsDir, chapter, dir), join(projectDir, dir), { recursive: true });
    }
    writeFileSync(
        join(projectDir, "gtkx.config.ts"),
        `export default { applicationId: ${JSON.stringify(domain)}, codegen: false };\n`,
    );
    execFileSync(join(websiteDir, "node_modules", ".bin", "gtkx"), ["codegen", "--cwd", projectDir]);

    return join(projectDir, "po");
};

const checkCatalogs = (): void => {
    for (const chapter of chapters) {
        const poDir = join(snapshotsDir, chapter, "po");
        if (!existsSync(poDir)) {
            continue;
        }
        const catalogs = readdirSync(poDir).filter((file) => /\.pot?$/.test(file));
        const template = catalogs.find((file) => file.endsWith(".pot"));
        if (template === undefined) {
            throw new Error(`figures/tutorial/${chapter}/po has no .pot template`);
        }
        const extractedDir = extractCatalogs(chapter, basename(template, ".pot"));
        for (const catalog of catalogs) {
            const extracted = readFileSync(join(extractedDir, catalog), "utf8");
            if (withoutCreationDate(extracted) === withoutCreationDate(readFileSync(join(poDir, catalog), "utf8"))) {
                continue;
            }
            if (isWrite) {
                writeFileSync(join(poDir, catalog), extracted);
            } else {
                problems.push(`figures/tutorial/${chapter}/po/${catalog} differs from what extraction produces`);
            }
        }
    }
};

checkSources();
checkCatalogs();

if (problems.length > 0) {
    throw new Error(
        `Chapter snapshots are out of date:\n${problems.map((problem) => `  ${problem}`).join("\n")}\n` +
            "`node figures/check-snapshots.ts --write` regenerates the catalogs.",
    );
}

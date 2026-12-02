import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FormatOptions, format } from "oxfmt";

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

const tutorialChapters = (): string[] => {
    const versioning = readFileSync(join(websiteDir, ".vitepress", "versioning.ts"), "utf8");
    const items = /const tutorialItems: DocumentationItem\[\] = \[([\s\S]*?)\];/.exec(versioning)?.[1];
    const chapters = [...(items ?? "").matchAll(/path: "tutorial\/([^"]+)"/g)].map((match) => match[1] ?? "");
    if (chapters.length === 0) {
        throw new Error("Found no tutorial chapters in website/.vitepress/versioning.ts");
    }

    return chapters.filter((chapter) => existsSync(join(snapshotsDir, chapter)));
};

type Oxfmtrc = FormatOptions & { overrides: { files: string[]; options: FormatOptions }[] };

const figureFormatOptions = (): FormatOptions => {
    const { overrides, ...options }: Oxfmtrc = JSON.parse(readFileSync(join(repositoryDir, ".oxfmtrc.json"), "utf8"));
    const figures = overrides.find((override) => override.files.includes("website/figures/{guide,tutorial}/**"));
    if (figures === undefined) {
        throw new Error("Found no oxfmt override for website/figures in .oxfmtrc.json");
    }

    return { ...options, ...figures.options };
};

const chapters = tutorialChapters();
const formatOptions = figureFormatOptions();
const problems: string[] = [];

const asSnapshot = async (file: string, text: string): Promise<string> => {
    if (file.includes("/fixtures/") || !/\.(tsx?|json)$/.test(file)) {
        return text;
    }
    const { code, errors } = await format(file, text, formatOptions);
    if (errors.length > 0) {
        throw new Error(`oxfmt can't format tutorial/${file}: ${errors.map((error) => error.message).join("; ")}`);
    }

    return code;
};

const checkSources = async (): Promise<void> => {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: appDir, encoding: "utf8" })
        .split("\0")
        .filter((file) => file !== "" && !UNSHOWN_FILES.has(file));
    for (const file of files) {
        const chapter = chapters.findLast((candidate) => existsSync(join(snapshotsDir, candidate, file)));
        if (chapter === undefined) {
            problems.push(`tutorial/${file} is in no chapter snapshot; add it to one or to UNSHOWN_FILES`);
            continue;
        }
        const expected = await asSnapshot(file, readFileSync(join(appDir, file), "utf8"));
        if (readFileSync(join(snapshotsDir, chapter, file), "utf8") !== expected) {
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
    execFileSync(join(websiteDir, "node_modules", ".bin", "gtkx"), ["codegen", "--cwd", projectDir], {
        stdio: "ignore",
    });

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

await checkSources();
checkCatalogs();

if (problems.length > 0) {
    throw new Error(
        `Chapter snapshots are out of date:\n${problems.map((problem) => `  ${problem}`).join("\n")}\n` +
            "`node figures/check-snapshots.ts --write` regenerates the catalogs.",
    );
}

import { isPathWithin } from "@gtkx/utils";
import { basename } from "node:path";
import type { NfpmPackager } from "./nfpm/config.js";
import type { DeploySettings, StagedFile } from "./types.js";
import { isSchemaDeclared } from "../settings/installed.js";
import { glitterCopies, glitterSchemaFiles } from "./glitter.js";
import { PACKAGED_SONAMES, type PackagedSoname, RUNTIME_SONAMES } from "./node-runtime/sonames.js";
import { sharedSchemaFiles } from "./payload/schemas.js";
import { type LibraryUser, listedLibraries, stagedBinaries } from "./shared-libraries.js";

type Relations = {
    deb: string[];
    rpm: string[];
};

type PackageNames = {
    deb: string;
    rpm: string;
};

type LibraryPackages = PackageNames & {
    extra: Relations;
    sharedLibraries: string[];
    schemaPrefixes: string[];
};

const SONAME_SUFFIX = "()(64bit)";
const GLES_SONAME = `libGLESv2.so.2${SONAME_SUFFIX}`;
const NO_EXTRA: Relations = { deb: [], rpm: [] };

const BASE_DEPENDS: Relations = {
    deb: ["hicolor-icon-theme", "adwaita-icon-theme", "gsettings-desktop-schemas"],
    rpm: ["hicolor-icon-theme", "adwaita-icon-theme", "gsettings-desktop-schemas"],
};

const BASE_SCHEMA_PREFIXES = ["org.gnome.desktop.", "org.gnome.system."];

const GTK_SHARED_LIBRARIES = [
    "libX11.so.6",
    "libXcursor.so.1",
    "libXdamage.so.1",
    "libXext.so.6",
    "libXfixes.so.3",
    "libXi.so.6",
    "libXinerama.so.1",
    "libXrandr.so.2",
    "libcairo-gobject.so.2",
    "libcairo-script-interpreter.so.2",
    "libcairo.so.2",
    "libepoxy.so.0",
    "libfontconfig.so.1",
    "libfribidi.so.0",
    "libgdk_pixbuf-2.0.so.0",
    "libgio-2.0.so.0",
    "libglib-2.0.so.0",
    "libgmodule-2.0.so.0",
    "libgobject-2.0.so.0",
    "libgraphene-1.0.so.0",
    "libgtk-4.so.1",
    "libharfbuzz-subset.so.0",
    "libharfbuzz.so.0",
    "libpango-1.0.so.0",
    "libpangocairo-1.0.so.0",
    "libpangoft2-1.0.so.0",
    "libpng16.so.16",
    "libtiff.so.6",
    "libvulkan.so.1",
    "libwayland-client.so.0",
    "libwayland-egl.so.1",
    "libxkbcommon.so.0",
];

const DEPENDS_BY_LIBRARY: Record<string, LibraryPackages> = {
    "Adw-1": {
        deb: "libadwaita-1-0",
        rpm: "libadwaita",
        extra: NO_EXTRA,
        sharedLibraries: ["libadwaita-1.so.0"],
        schemaPrefixes: [],
    },
    "Gtk-4.0": {
        deb: "libgtk-4-1",
        rpm: "gtk4",
        extra: { deb: [], rpm: [GLES_SONAME] },
        sharedLibraries: GTK_SHARED_LIBRARIES,
        schemaPrefixes: ["org.gtk.gtk4."],
    },
};

const RUNTIME_PACKAGES: Record<PackagedSoname, PackageNames> = {
    "libatomic.so.1": { deb: "libatomic1", rpm: `libatomic.so.1${SONAME_SUFFIX}` },
    "libgcc_s.so.1": { deb: "libgcc-s1", rpm: `libgcc_s.so.1${SONAME_SUFFIX}` },
    "libstdc++.so.6": { deb: "libstdc++6", rpm: `libstdc++.so.6${SONAME_SUFFIX}` },
};

const RUNTIME_DEPENDS: Relations = {
    deb: PACKAGED_SONAMES.map((soname) => RUNTIME_PACKAGES[soname].deb),
    rpm: PACKAGED_SONAMES.map((soname) => RUNTIME_PACKAGES[soname].rpm),
};

const debRelation = (name: string, minimum: string | undefined): string =>
    minimum === undefined ? name : `${name} (>= ${minimum})`;

const rpmRelation = (name: string, minimum: string | undefined): string =>
    minimum === undefined ? name : `${name} >= ${minimum}`;

const isSoname = (sharedLibrary: string): boolean => !sharedLibrary.includes("/");
const rpmSoname = (soname: string): string => `${soname}${SONAME_SUFFIX}`;

const libraryDepends = (settings: DeploySettings): Relations => {
    const deb: string[] = [];
    const rpm: string[] = [];

    for (const library of settings.libraries) {
        const packages = DEPENDS_BY_LIBRARY[library];

        if (packages !== undefined) {
            const minimum = settings.minimumLibraryVersions[library];
            deb.push(debRelation(packages.deb, minimum), ...packages.extra.deb);
            rpm.push(rpmRelation(packages.rpm, minimum), ...packages.extra.rpm);
        }
    }

    return { deb, rpm };
};

const glitterRelations = (
    settings: DeploySettings,
    packager: NfpmPackager,
    relation: "depends" | "recommends",
): string[] => settings.glitter.flatMap((release) => release.relations.flatMap((listed) => listed[packager][relation]));

const resolveSystemLibraries = (settings: DeploySettings, staged: StagedFile[]): LibraryUser[] => {
    const copies = glitterCopies(
        settings.glitter,
        staged.map((file) => file.rel),
    );

    const contained = new Set(staged.map((file) => basename(file.rel)));
    const appFiles = staged.filter((file) => !copies.some((copy) => isPathWithin(copy, file.rel)));

    return [...listedLibraries(settings), ...stagedBinaries(settings, appFiles)].map(({ name, sharedLibraries }) => ({
        name,
        sharedLibraries: sharedLibraries.filter(
            (sharedLibrary) => !contained.has(sharedLibrary) && !RUNTIME_SONAMES.has(sharedLibrary),
        ),
    }));
};

const isCovered = (settings: DeploySettings, packager: NfpmPackager, sharedLibrary: string): boolean =>
    packager === "rpm"
        ? isSoname(sharedLibrary)
        : settings.libraries.some((library) => DEPENDS_BY_LIBRARY[library]?.sharedLibraries.includes(sharedLibrary)) ||
          glitterRelations(settings, "rpm", "depends").includes(rpmSoname(sharedLibrary));

const uncoveredLibraries = (
    settings: DeploySettings,
    systemLibraries: LibraryUser[],
    packager: NfpmPackager,
): LibraryUser[] => {
    if ((settings.deploy.depends?.[packager] ?? []).length > 0) {
        return [];
    }

    return systemLibraries
        .map(({ name, sharedLibraries }) => ({
            name,
            sharedLibraries: sharedLibraries.filter((sharedLibrary) => !isCovered(settings, packager, sharedLibrary)),
        }))
        .filter((uncovered) => uncovered.sharedLibraries.length > 0);
};

const uncoveredSchemas = (settings: DeploySettings, staged: StagedFile[], packager: NfpmPackager): string[] => {
    if ((settings.deploy.depends?.[packager] ?? []).length > 0) {
        return [];
    }

    const covered = [
        ...BASE_SCHEMA_PREFIXES,
        ...settings.libraries.flatMap((library) => DEPENDS_BY_LIBRARY[library]?.schemaPrefixes ?? []),
    ];

    const shipped = [...glitterSchemaFiles(settings), ...sharedSchemaFiles(staged)];

    return settings.settingsSchemas.filter(
        (id) => !covered.some((prefix) => id.startsWith(prefix)) && !isSchemaDeclared(shipped, id),
    );
};

const unwrittenMinimums = (settings: DeploySettings, packager: NfpmPackager): string[] => {
    if ((settings.deploy.depends?.[packager] ?? []).length > 0) {
        return [];
    }

    return settings.libraries
        .filter((library) => DEPENDS_BY_LIBRARY[library] === undefined)
        .flatMap((library) => {
            const minimum = settings.minimumLibraryVersions[library];

            return minimum === undefined ? [] : [`${library} >= ${minimum}`];
        });
};

const glibcDepends = (glibcMinimum: string | null): Relations =>
    glibcMinimum === null
        ? { deb: [], rpm: [] }
        : { deb: [debRelation("libc6", glibcMinimum)], rpm: [rpmRelation("glibc", glibcMinimum)] };

const dedupe = (entries: string[]): string[] => [...new Set(entries)];

const resolveDepends = (
    settings: DeploySettings,
    systemLibraries: LibraryUser[],
    glibcMinimum: string | null,
): Relations => {
    const fromLibraries = libraryDepends(settings);
    const fromGlibc = glibcDepends(glibcMinimum);
    const extra = settings.deploy.depends ?? {};

    return {
        deb: dedupe([
            ...fromLibraries.deb,
            ...BASE_DEPENDS.deb,
            ...fromGlibc.deb,
            ...RUNTIME_DEPENDS.deb,
            ...glitterRelations(settings, "deb", "depends"),
            ...(extra.deb ?? []),
        ]),
        rpm: dedupe([
            ...fromLibraries.rpm,
            ...systemLibraries.flatMap(({ sharedLibraries }) => sharedLibraries.filter(isSoname).map(rpmSoname)),
            ...BASE_DEPENDS.rpm,
            ...fromGlibc.rpm,
            ...RUNTIME_DEPENDS.rpm,
            ...glitterRelations(settings, "rpm", "depends"),
            ...(extra.rpm ?? []),
        ]),
    };
};

const resolveRecommends = (settings: DeploySettings, packager: NfpmPackager): string[] =>
    dedupe([
        ...glitterRelations(settings, packager, "recommends"),
        ...(settings.deploy.relations?.recommends?.[packager] ?? []),
    ]);

export {
    resolveDepends,
    resolveRecommends,
    resolveSystemLibraries,
    uncoveredLibraries,
    uncoveredSchemas,
    unwrittenMinimums,
};

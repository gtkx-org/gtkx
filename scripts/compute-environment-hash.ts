import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

type Output = { status: number | null; stdout: string };
type Query = { command: string; args: string[]; output: Promise<Output> };
type Library = { pkg: string; filename: string; version: Query; libdir: Query };

const hash = createHash("sha256");
const mode = process.argv[2];

const compare = (left: string, right: string): number => left.localeCompare(right, "en");

const add = (value: unknown): void => {
    hash.update(JSON.stringify(value));
    hash.update("\n");
};

const query = (command: string, args: string[]): Query => ({
    command,
    args,
    output: new Promise((settle) => {
        execFile(command, args, { encoding: "utf8" }, (error, stdout) => {
            settle({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout });
        });
    }),
});

const read = async ({ command, args, output }: Query): Promise<string> => {
    const { status, stdout } = await output;
    add([command, args, status, stdout]);

    return status === 0 ? stdout.trim() : "";
};

const addFile = (path: string): void => {
    if (!existsSync(path)) {
        return;
    }

    add(path);
    hash.update(readFileSync(path));
};

const addEnvironment = (variables: string[], prefixes: string[]): void => {
    const names = Object.keys(process.env)
        .filter((name) => variables.includes(name) || prefixes.some((prefix) => name.startsWith(prefix)))
        .toSorted(compare);

    add(names.map((name) => [name, process.env[name]]));
};

const addDirectory = (path: string, extension: string): void => {
    add(path);

    if (!existsSync(path)) {
        return;
    }

    const names = readdirSync(path)
        .filter((entry) => entry.endsWith(extension))
        .toSorted(compare);

    for (const name of names) {
        addFile(join(path, name));
    }
};

const library = (pkg: string, filename: string): Library => ({
    pkg,
    filename,
    version: query("pkg-config", ["--modversion", pkg]),
    libdir: query("pkg-config", ["--variable=libdir", pkg]),
});

const addLibraries = async (libraries: Library[]): Promise<void> => {
    for (const { pkg, filename, version, libdir } of libraries) {
        await read(version);
        const directories = [...(process.env.LD_LIBRARY_PATH ?? "").split(":"), await read(libdir)].filter(Boolean);
        const path = directories.map((directory) => join(directory, filename)).find(existsSync);
        add([pkg, filename, path]);

        if (path !== undefined) {
            addFile(path);
        }
    }
};

const glib = (): Library[] => [
    library("glib-2.0", "libglib-2.0.so.0"),
    library("gobject-2.0", "libgobject-2.0.so.0"),
    library("gio-2.0", "libgio-2.0.so.0"),
];

const addRuntime = async (): Promise<void> => {
    addEnvironment(["GTKX_GIR_PATH", "GI_TYPELIB_PATH", "LD_LIBRARY_PATH", "PKG_CONFIG"], ["PKG_CONFIG_"]);

    const libraries = [
        ...glib(),
        library("cairo", "libcairo.so.2"),
        library("pango", "libpango-1.0.so.0"),
        library("pangocairo", "libpangocairo-1.0.so.0"),
        library("gdk-pixbuf-2.0", "libgdk_pixbuf-2.0.so.0"),
        library("gtk4", "libgtk-4.so.1"),
        library("libadwaita-1", "libadwaita-1.so.0"),
        library("gtksourceview-5", "libgtksourceview-5.so.0"),
        library("webkitgtk-6.0", "libwebkitgtk-6.0.so.4"),
    ];

    const girdir = query("pkg-config", ["--variable=girdir", "gobject-introspection-1.0"]);
    const libdir = query("pkg-config", ["--variable=libdir", "gobject-introspection-1.0"]);
    const typelibdir = query("pkg-config", ["--variable=typelibdir", "gobject-introspection-1.0"]);
    await addLibraries(libraries);
    const pkgConfigGirPath = await read(girdir);
    const pkgConfigLibPath = await read(libdir);
    const pkgConfigTypelibPath = await read(typelibdir);

    const paths = [
        ...(process.env.GTKX_GIR_PATH ?? "").split(":"),
        "/usr/share/gir-1.0",
        pkgConfigGirPath,
        pkgConfigLibPath === "" ? "" : join(pkgConfigLibPath, "gir-1.0"),
    ];

    const directories = new Set(paths.filter(Boolean).map((entry) => resolve(process.cwd(), entry)));

    const typelibDirectories = new Set(
        [
            ...directories,
            ...(process.env.GI_TYPELIB_PATH ?? "").split(":"),
            pkgConfigTypelibPath,
            "/usr/lib64/girepository-1.0",
            "/usr/lib/girepository-1.0",
        ]
            .filter(Boolean)
            .map((entry) => resolve(process.cwd(), entry)),
    );

    for (const path of directories) {
        addDirectory(path, ".gir");
    }

    for (const path of typelibDirectories) {
        addDirectory(path, ".typelib");
    }
};

const addNative = async (): Promise<void> => {
    addEnvironment(
        [
            "CARGO_ENCODED_RUSTFLAGS",
            "CC",
            "CXX",
            "CFLAGS",
            "CXXFLAGS",
            "CPPFLAGS",
            "AR",
            "LD",
            "LDFLAGS",
            "PKG_CONFIG",
            "LIBRARY_PATH",
            "LD_LIBRARY_PATH",
            "CPATH",
            "C_INCLUDE_PATH",
            "CPLUS_INCLUDE_PATH",
        ],
        [
            "RUST",
            "CARGO_BUILD_",
            "CARGO_TARGET_",
            "CARGO_PROFILE_",
            "CC_",
            "CXX_",
            "CFLAGS_",
            "CXXFLAGS_",
            "AR_",
            "PKG_CONFIG_",
            "HOST_",
            "TARGET_",
            "LIBFFI_",
            "GLIB_",
            "GOBJECT_",
            "GIO_",
        ],
    );

    const commands = new Set(
        ["cc", "c++", "ar", "ld", process.env.CC, process.env.CXX].filter(
            (value): value is string => value !== undefined,
        ),
    );

    const versions = [
        query(process.env.RUSTC ?? "rustc", ["-vV"]),
        query("cargo", ["--version"]),
        ...[...commands].map((command) => query(command, ["--version"])),
    ];

    const libraries = glib();
    const libffi = query("pkg-config", ["--modversion", "libffi"]);
    const flags = query("pkg-config", ["--cflags", "--libs", "glib-2.0", "gobject-2.0", "gio-2.0"]);

    for (const version of versions) {
        await read(version);
    }

    await addLibraries(libraries);
    await read(libffi);
    await read(flags);

    const directories = new Set(
        [
            join(homedir(), ".cargo"),
            process.env.CARGO_HOME,
            ".cargo",
            "packages/.cargo",
            "packages/native/.cargo",
        ].filter((value): value is string => value !== undefined),
    );

    for (const directory of directories) {
        addFile(join(directory, "config"));
        addFile(join(directory, "config.toml"));
    }

    const suffix = `linux-${process.arch}-gnu`;
    const names = [`native.${suffix}.node`, `index.${suffix}.js`, `index.${suffix}.d.ts`];

    for (const name of names) {
        const artifact = join("packages/native/artifacts", name);
        addFile(artifact);
        addFile(`${artifact}.sha256`);
    }
};

add([process.versions.node, process.platform, process.arch]);
addFile("/etc/os-release");
await read(query("getconf", ["GNU_LIBC_VERSION"]));

if (mode === "runtime") {
    await addRuntime();
} else if (mode === "native") {
    await addNative();
} else {
    throw new Error("Expected a runtime or native environment");
}

process.stdout.write(`${hash.digest("hex")}\n`);

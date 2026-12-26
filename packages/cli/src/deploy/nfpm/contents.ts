import { sortStrings } from "@gtkx/utils";
import { posix } from "node:path";
import type { StagedFile } from "../types.js";

type NfpmContent = {
    src?: string;
    dst: string;
    type?: string;
    file_info?: { mode: number };
};

const CONFIGURATION_TREE = "/etc/";
const CONFIGURATION_TYPE = "config|noreplace";
const DROP_IN_DIRECTORY_SUFFIX = ".d";

const FILESYSTEM_OWNED_PREFIXES = new Set([
    "/bin",
    "/etc",
    "/etc/X11",
    "/etc/default",
    "/etc/opt",
    "/etc/skel",
    "/etc/sysconfig",
    "/etc/systemd",
    "/etc/systemd/system",
    "/etc/systemd/user",
    "/etc/xdg",
    "/etc/xdg/autostart",
    "/lib",
    "/lib64",
    "/opt",
    "/sbin",
    "/srv",
    "/usr",
    "/usr/bin",
    "/usr/lib",
    "/usr/lib/systemd",
    "/usr/lib/systemd/system",
    "/usr/lib/systemd/user",
    "/usr/lib64",
    "/usr/libexec",
    "/usr/sbin",
    "/usr/share",
    "/usr/share/applications",
    "/usr/share/bash-completion",
    "/usr/share/bash-completion/completions",
    "/usr/share/dbus-1",
    "/usr/share/dbus-1/services",
    "/usr/share/dbus-1/system-services",
    "/usr/share/doc",
    "/usr/share/fish",
    "/usr/share/glib-2.0",
    "/usr/share/glib-2.0/schemas",
    "/usr/share/help",
    "/usr/share/icons",
    "/usr/share/licenses",
    "/usr/share/locale",
    "/usr/share/man",
    "/usr/share/metainfo",
    "/usr/share/mime",
    "/usr/share/mime/packages",
    "/usr/share/pixmaps",
    "/usr/share/polkit-1",
    "/usr/share/polkit-1/actions",
    "/usr/share/zsh",
    "/usr/share/zsh/site-functions",
    "/var",
    "/var/cache",
    "/var/lib",
    "/var/log",
    "/var/opt",
    "/var/spool",
]);

const FILESYSTEM_OWNED_TREES = ["/usr/share/icons/", "/usr/share/locale/", "/usr/share/man/"];

const contentFor = (prefix: string, file: StagedFile): NfpmContent => {
    const destination = posix.resolve(prefix, file.rel);

    if (file.linkTarget !== null) {
        return { src: file.linkTarget, dst: destination, type: "symlink" };
    }

    return {
        src: file.abs,
        dst: destination,
        ...(destination.startsWith(CONFIGURATION_TREE) && { type: CONFIGURATION_TYPE }),
        file_info: { mode: file.mode },
    };
};

const isFilesystemOwned = (directory: string): boolean =>
    FILESYSTEM_OWNED_PREFIXES.has(directory) ||
    directory.endsWith(DROP_IN_DIRECTORY_SUFFIX) ||
    FILESYSTEM_OWNED_TREES.some((tree) => directory.startsWith(tree));

const parentDirectories = (destination: string): string[] => {
    const parts = destination.split("/").slice(1, -1);

    return parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
};

const ownedDirectories = (contents: NfpmContent[]): string[] => {
    const directories = new Set(contents.flatMap((entry) => parentDirectories(entry.dst)));

    return sortStrings([...directories].filter((directory) => !isFilesystemOwned(directory)));
};

const directoryContent = (destination: string): NfpmContent => ({
    dst: destination,
    type: "dir",
    file_info: { mode: 0o755 },
});

const nfpmContents = (prefix: string, files: StagedFile[], shouldOwnDirectories: boolean): NfpmContent[] => {
    const contents = files.map((file) => contentFor(prefix, file));

    if (!shouldOwnDirectories) {
        return contents;
    }

    return [...ownedDirectories(contents).map(directoryContent), ...contents];
};

export { nfpmContents };

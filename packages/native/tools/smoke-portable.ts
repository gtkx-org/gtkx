import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { GLITTER_LIB_DIR } from "./glitter.ts";

const IMAGE = "docker.io/library/almalinux:8";
const PORTABLE = join(import.meta.dirname, "..", "build", "portable");
const ADDON = `native.linux-${process.arch}-gnu.node`;
const NODE = basename(process.execPath);

const LOAD_ADDON = `
tar -x -C /opt
dnf -q -y install libatomic
LD_LIBRARY_PATH=/opt/glib "/opt/${NODE}" -e 'require("/opt/${ADDON}")'
`;

const files = execFileSync(
    resolveExecutable("tar"),
    ["-c", "-C", dirname(process.execPath), NODE, "-C", PORTABLE, ADDON, "-C", GLITTER_LIB_DIR, "glib"],
    { maxBuffer: Number.POSITIVE_INFINITY },
);

execFileSync(
    resolveExecutable("docker"),
    ["run", "--rm", "--interactive", "--name", `gtkx-glitter-${String(process.pid)}`, IMAGE, "sh", "-ec", LOAD_ADDON],
    { input: files, stdio: ["pipe", "inherit", "inherit"] },
);

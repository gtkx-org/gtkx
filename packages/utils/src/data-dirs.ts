import { homedir } from "node:os";
import { join } from "node:path";

/** The value that stands in for an unset or empty `XDG_DATA_DIRS`. */
const XDG_DATA_DIRS_DEFAULT = "/usr/local/share:/usr/share";

/**
 * Returns the data directories GLib searches, in precedence order: `XDG_DATA_HOME`, or `~/.local/share` without it,
 * then the directories of `XDG_DATA_DIRS`, or `/usr/local/share` and `/usr/share` without it.
 */
const dataDirs = (): string[] => [
    process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
    ...(process.env.XDG_DATA_DIRS || XDG_DATA_DIRS_DEFAULT).split(":").filter((dir) => dir.length > 0),
];

export { dataDirs, XDG_DATA_DIRS_DEFAULT };

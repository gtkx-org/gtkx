import { homedir } from "node:os";
import { join } from "node:path";

const XDG_DATA_DIRS_DEFAULT = "/usr/local/share:/usr/share";

const dataDirs = (): string[] => [
    process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
    ...(process.env.XDG_DATA_DIRS || XDG_DATA_DIRS_DEFAULT).split(":").filter((dir) => dir.length > 0),
];

export { dataDirs, XDG_DATA_DIRS_DEFAULT };

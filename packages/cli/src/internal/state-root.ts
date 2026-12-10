import { homedir } from "node:os";
import { join } from "node:path";

const STATE_NAMESPACE = "gtkx";

const stateRoot = (): string => {
    const base = process.env.XDG_STATE_HOME;

    return join(base !== undefined && base.length > 0 ? base : join(homedir(), ".local", "state"), STATE_NAMESPACE);
};

export { stateRoot };

import { createLogger, type Logger } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";

const log: Logger = createLogger("navigation");
let hasWarned = false;

const warnRemovedContent = (): void => {
    if (hasWarned || process.env.NODE_ENV === "production") {
        return;
    }

    hasWarned = true;

    log.warn(
        "Going back to the sidebar of a collapsed split view navigator removes its content screens. GTKX 3 will keep " +
            "them mounted; set future.v3KeptSplitViewContent to keep them now.",
    );
};

const isContentKept = (isCollapsed: boolean): boolean => {
    if (isCollapsed && !future.v3KeptSplitViewContent) {
        warnRemovedContent();
    }

    return isCollapsed && future.v3KeptSplitViewContent;
};

export { isContentKept };

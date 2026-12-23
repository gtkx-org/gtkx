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

/**
 * Returns whether going back to the sidebar keeps the content screens of a split view navigator, which it does in
 * collapsed panes under `future.v3KeptSplitViewContent`. Without the flag it logs a warning in development.
 */
const isContentKept = (isCollapsed: boolean): boolean => {
    if (isCollapsed && !future.v3KeptSplitViewContent) {
        warnRemovedContent();
    }

    return isCollapsed && future.v3KeptSplitViewContent;
};

export { isContentKept };

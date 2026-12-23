import { createLogger, type Logger } from "@gtkx/utils";

const log: Logger = createLogger("runtime");
const replyDescriptors = { areClosed: false };
const returnedLists: WeakSet<object> = new WeakSet();
let hasWarned = false;

const warnReturnedAgain = (fdList: object): void => {
    if (hasWarned || process.env.NODE_ENV === "production") {
        return;
    }

    if (!returnedLists.has(fdList)) {
        returnedLists.add(fdList);
        return;
    }

    hasWarned = true;
    log.warn(
        "An exported D-Bus method returned a Gio.UnixFDList it had returned before. GTKX 3 will close the " +
            "descriptors in a list once the reply is sent, so return a new list from each call; set " +
            "future.v3ClosedReplyDescriptors to close them now.",
    );
};

/**
 * Lets `Gio.exportDBusObject` close the file descriptors a method returns once the reply is sent, as
 * `future.v3ClosedReplyDescriptors` asks.
 */
function closeReplyDescriptors(): void {
    replyDescriptors.areClosed = true;
}

/**
 * Returns whether to close the descriptors in `fdList`, which an exported D-Bus method returned, once the reply is
 * sent, as `closeReplyDescriptors` asks. Otherwise it logs a warning in development about a list returned before.
 */
function areReplyDescriptorsClosed(fdList: object): boolean {
    if (!replyDescriptors.areClosed) {
        warnReturnedAgain(fdList);
    }

    return replyDescriptors.areClosed;
}

export { areReplyDescriptorsClosed, closeReplyDescriptors };

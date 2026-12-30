const MAX_TIMER_DELAY = 2_147_483_647;
let timer: NodeJS.Timeout | undefined;
let isKeptAlive = false;
let holds = 0;
let isStopped = false;

const update = (): void => {
    if (!isStopped && (isKeptAlive || holds > 0)) {
        timer ??= setInterval(() => {}, MAX_TIMER_DELAY);
    } else {
        clearInterval(timer);
        timer = undefined;
    }
};

/**
 * Keeps the Node event loop alive for native work in a helper process. This switch is not reference counted:
 * coordinate overlapping operations and disable it only after the last operation finishes. Application elements
 * manage this automatically, and pending GTKX promises hold the event loop on their own. Calling {@link quit}
 * releases the hold and prevents it from being enabled again.
 *
 * @param isEnabled `true` to hold the event loop open, `false` to release it.
 */
const keepAlive = (isEnabled: boolean): void => {
    isKeptAlive = isEnabled;
    update();
};

const holdEventLoop = (): (() => void) => {
    let isHeld = true;
    holds += 1;
    update();

    return () => {
        if (isHeld) {
            isHeld = false;
            holds -= 1;
            update();
        }
    };
};

const stopKeepingAlive = (): void => {
    isStopped = true;
    update();
};

export { holdEventLoop, keepAlive, MAX_TIMER_DELAY, stopKeepingAlive };

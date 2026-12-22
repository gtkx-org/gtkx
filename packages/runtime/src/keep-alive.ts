const MAX_TIMER_DELAY = 2_147_483_647;

let timer: NodeJS.Timeout | undefined;
let enabled = false;
let holds = 0;
let stopped = false;

const update = (): void => {
    if (!stopped && (enabled || holds > 0)) {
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
 * @param enable `true` to hold the event loop open, `false` to release it.
 */
const keepAlive = (enable: boolean): void => {
    enabled = enable;
    update();
};

/**
 * Holds the event loop open beside {@link keepAlive} until the returned function is first called, or until
 * {@link quit} runs.
 */
const holdEventLoop = (): (() => void) => {
    let held = true;
    holds += 1;
    update();

    return () => {
        if (held) {
            held = false;
            holds -= 1;
            update();
        }
    };
};

const stopKeepingAlive = (): void => {
    stopped = true;
    update();
};

export { holdEventLoop, keepAlive, MAX_TIMER_DELAY, stopKeepingAlive };

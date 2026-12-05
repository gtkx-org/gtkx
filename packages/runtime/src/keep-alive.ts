const MAX_TIMER_DELAY = 2_147_483_647;

let timer: NodeJS.Timeout | undefined;
let stopped = false;

/**
 * Keeps the Node event loop alive for native work in a helper process. This switch is not reference counted:
 * coordinate overlapping operations and disable it only after the last operation finishes. Application elements
 * manage this automatically. Calling {@link quit} releases the hold and prevents it from being enabled again.
 *
 * @param enable `true` to hold the event loop open, `false` to release it.
 */
const keepAlive = (enable: boolean): void => {
    if (stopped) {
        return;
    }

    if (enable) {
        timer ??= setInterval(() => {}, MAX_TIMER_DELAY);
    } else {
        clearInterval(timer);
        timer = undefined;
    }
};

const stopKeepingAlive = (): void => {
    keepAlive(false);
    stopped = true;
};

export { keepAlive, stopKeepingAlive };

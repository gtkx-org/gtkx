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

const setKeptAlive = (isEnabled: boolean): void => {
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

export { holdEventLoop, MAX_TIMER_DELAY, setKeptAlive, stopKeepingAlive };

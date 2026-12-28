const refresh = { isRunning: false };

const isFastRefreshing = (): boolean => refresh.isRunning;

const setFastRefreshing = (isRunning: boolean): void => {
    refresh.isRunning = isRunning;
};

export { isFastRefreshing, setFastRefreshing };

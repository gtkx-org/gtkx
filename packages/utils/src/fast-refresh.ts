const refresh = { isRunning: false };

/** Tells whether `gtkx dev` is applying an edit to the running application with Fast Refresh. */
const isFastRefreshing = (): boolean => refresh.isRunning;

/** Records that `gtkx dev` starts or ends a Fast Refresh, for {@link isFastRefreshing}. */
const setFastRefreshing = (isRunning: boolean): void => {
    refresh.isRunning = isRunning;
};

export { isFastRefreshing, setFastRefreshing };

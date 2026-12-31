import type { APPLICATION_ID_IN_USE } from "./error/application-id-in-use.ts";
import type { CONSTRUCT_ONLY_PROP_CHANGE } from "./error/construct-only-prop-change.ts";

type RefusedChange = typeof APPLICATION_ID_IN_USE | typeof CONSTRUCT_ONLY_PROP_CHANGE;
type RefusedChangeHandler = (change: RefusedChange) => void;

const refresh: { onRefusedChange: RefusedChangeHandler | null } = { onRefusedChange: null };

const isFastRefreshing = (): boolean => refresh.onRefusedChange !== null;

const startFastRefresh = (onRefusedChange: RefusedChangeHandler): void => {
    refresh.onRefusedChange = onRefusedChange;
};

const endFastRefresh = (): void => {
    refresh.onRefusedChange = null;
};

const refuseChange = (change: RefusedChange, message: string): void => {
    if (refresh.onRefusedChange === null) {
        throw Object.assign(new Error(message), { code: change });
    }

    refresh.onRefusedChange(change);
};

export {
    endFastRefresh,
    isFastRefreshing,
    type RefusedChange,
    type RefusedChangeHandler,
    refuseChange,
    startFastRefresh,
};

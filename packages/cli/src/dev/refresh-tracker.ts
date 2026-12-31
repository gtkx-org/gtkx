import { endFastRefresh, isFastRefreshing, type RefusedChangeHandler, startFastRefresh } from "@gtkx/utils";

type RefreshTracker = {
    performRefresh: (onRefusedChange: RefusedChangeHandler) => void;
    isRefreshing: () => boolean;
};

const createRefreshTracker = (performRefresh: () => void): RefreshTracker => ({
    performRefresh: (onRefusedChange) => {
        startFastRefresh(onRefusedChange);

        try {
            performRefresh();
        } finally {
            setTimeout(endFastRefresh, 0);
        }
    },
    isRefreshing: isFastRefreshing,
});

export { createRefreshTracker, type RefreshTracker };

import { isFastRefreshing, setFastRefreshing } from "@gtkx/utils";

type RefreshTracker = {
    performRefresh: () => void;
    isRefreshing: () => boolean;
};

const createRefreshTracker = (performRefresh: () => void): RefreshTracker => ({
    performRefresh: () => {
        setFastRefreshing(true);

        try {
            performRefresh();
        } finally {
            setTimeout(() => {
                setFastRefreshing(false);
            }, 0);
        }
    },
    isRefreshing: isFastRefreshing,
});

export { createRefreshTracker, type RefreshTracker };

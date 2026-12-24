import type * as Gdk from "@gtkx/gi/gdk";
import { useSyncExternalStore } from "react";

export const useHighestRefreshRate = (monitors: Gdk.Monitor[]): number => {
    const subscribe = (onChange: () => void) => {
        for (const monitor of monitors) {
            monitor.on("notify::refresh-rate", onChange);
        }

        return () => {
            for (const monitor of monitors) {
                monitor.off("notify::refresh-rate", onChange);
            }
        };
    };

    return useSyncExternalStore(subscribe, () =>
        Math.max(0, ...monitors.map((monitor) => monitor.getRefreshRate())),
    );
};

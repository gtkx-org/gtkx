import type { DrawerNavigationState, DrawerStatus, ParamListBase } from "@react-navigation/core";
import { type Context, createContext, useContext } from "react";

const DrawerStatusContext: Context<DrawerStatus | null> = createContext<DrawerStatus | null>(null);

const getDrawerStatus = (state: DrawerNavigationState<ParamListBase>): DrawerStatus =>
    state.history.findLast((entry) => entry.type === "drawer")?.status ?? state.default;

/**
 * Returns whether the sidebar of the nearest drawer navigator is `"open"` or `"closed"`, as in
 * `@react-navigation/drawer`. It works in the drawer's screens, headers and `drawerContent`, and in the screens of the
 * navigators nested in it.
 */
const useDrawerStatus = (): DrawerStatus => {
    const status = useContext(DrawerStatusContext);

    if (status === null) {
        throw new Error("useDrawerStatus must be called inside a drawer navigator.");
    }

    return status;
};

export { DrawerStatusContext, getDrawerStatus, useDrawerStatus };

import type { ParamListBase, RouterConfigOptions, StackNavigationState } from "@react-navigation/core";
import { StackRouter } from "@react-navigation/routers";
import { future } from "virtual:gtkx-config";
import { isContentKept } from "./kept-content.js";

type StackState = StackNavigationState<ParamListBase>;
type StackRoute = StackState["routes"][number];
type StackRouterFactory = typeof StackRouter;
type StackRouterInstance = ReturnType<StackRouterFactory>;
type SidebarSlot = { route: StackRoute | undefined; serial: number };
type RouterAction = Parameters<StackRouterInstance["getStateForAction"]>[1];
type StateResult = ReturnType<StackRouterInstance["getStateForAction"]>;
type SavedState = Parameters<StackRouterInstance["getRehydratedState"]>[0];

const CONTENT_ACTIONS = new Set(["POP_TO", "POP_TO_TOP", "REPLACE"]);

const sidebarName = (config: RouterConfigOptions): string | undefined => config.routeNames[0];

const buildSidebarRoute = (slot: SidebarSlot, config: RouterConfigOptions, name: string): StackRoute => {
    slot.serial += 1;

    return { key: `${name}-sidebar-${String(slot.serial)}`, name, params: config.routeParamList[name] };
};

const resolveSidebarRoute = (slot: SidebarSlot, state: StackState, config: RouterConfigOptions): StackRoute => {
    const name = sidebarName(config) ?? "";
    const existing = state.routes.find((route) => route.name === name);
    const cached = slot.route?.name === name ? slot.route : undefined;

    return existing ?? cached ?? buildSidebarRoute(slot, config, name);
};

const pinSidebar = (slot: SidebarSlot, state: StackState, config: RouterConfigOptions): StackState => {
    const name = sidebarName(config);

    if (name === undefined || state.routes[0]?.name === name) {
        slot.route = state.routes[0];

        return state;
    }

    const sidebar = resolveSidebarRoute(slot, state, config);
    const routes = [sidebar, ...state.routes.filter((route) => route.name !== name)];
    const focusedKey = state.routes[state.index]?.key;
    const index = routes.findIndex((route) => route.key === focusedKey);
    slot.route = sidebar;

    return { ...state, routes, index: index === -1 ? routes.length - 1 : index };
};

const wasSidebarShown = (saved: SavedState, config: RouterConfigOptions): boolean =>
    future.v3KeptSplitViewContent &&
    saved.stale !== false &&
    saved.index === 0 &&
    saved.routes[0]?.name === sidebarName(config);

const asSelection = (action: RouterAction): RouterAction => {
    if (action.type !== "NAVIGATE" || action.payload.pop !== undefined) {
        return action;
    }

    return { ...action, payload: { ...action.payload, pop: true } };
};

const refocusContent = (state: StackState, action: RouterAction): StackState =>
    CONTENT_ACTIONS.has(action.type) ? { ...state, index: state.routes.length - 1 } : state;

const pinActionResult = (slot: SidebarSlot, result: StateResult, config: RouterConfigOptions): StateResult =>
    result?.stale === false ? pinSidebar(slot, result, config) : result;

const withPinnedSidebar = (
    router: StackRouterInstance,
    slot: SidebarSlot,
    isCollapsed: () => boolean,
): StackRouterInstance => ({
    ...router,
    getInitialState: (config) => pinSidebar(slot, router.getInitialState(config), config),
    getRehydratedState: (state, config) => {
        const restored = pinSidebar(slot, router.getRehydratedState(state, config), config);

        return wasSidebarShown(state, config) ? { ...restored, index: 0 } : restored;
    },
    getStateForRouteNamesChange: (state, config) =>
        pinSidebar(slot, router.getStateForRouteNamesChange(state, config), config),
    getStateForAction: (state, action, config) => {
        if (action.type === "GO_BACK" && state.index === 1 && isContentKept(isCollapsed())) {
            return { ...state, index: 0 };
        }

        const result = router.getStateForAction(refocusContent(state, action), asSelection(action), config);

        return pinActionResult(slot, result, config);
    },
    getStateForRouteFocus: (state, key) => {
        const isCoveredSidebar = state.index > 0 && state.routes[0]?.key === key;

        if (isCoveredSidebar && !isCollapsed()) {
            return state;
        }

        return isCoveredSidebar && isContentKept(true)
            ? { ...state, index: 0 }
            : router.getStateForRouteFocus(state, key);
    },
});

const createSplitViewRouter =
    (isCollapsed: () => boolean): StackRouterFactory =>
    (options) =>
        withPinnedSidebar(StackRouter(options), { route: undefined, serial: 0 }, isCollapsed);

export { createSplitViewRouter };

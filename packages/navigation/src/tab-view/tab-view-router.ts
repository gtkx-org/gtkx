import type {
    CommonNavigationAction,
    NavigationAction,
    ParamListBase,
    PartialState,
    Router,
    RouterConfigOptions,
} from "@react-navigation/core";
import { BaseRouter } from "@react-navigation/routers";
import type { TabViewActionType, TabViewNavigationState, TabViewOpenOptions, TabViewRouterOptions } from "./types.js";

type State = TabViewNavigationState<ParamListBase>;
type Route = State["routes"][number];
type DropLeftTabsAction = { type: "DROP_LEFT_TABS" };
type Action = TabViewActionType | DropLeftTabsAction | CommonNavigationAction;
type ArrangeAction = Exclude<Action, { type: "OPEN_TAB" | "CLOSE_TAB" | "NAVIGATE" }>;
type Result = State | PartialState<State> | null;
type OpenTabAction = Extract<TabViewActionType, { type: "OPEN_TAB" }>;
type OpenPayload = OpenTabAction["payload"] & Pick<Route, "state">;
type Placement = Pick<State, "routes" | "index" | "pinnedKeys" | "parents">;

type ExistingTab = {
    route: Route;
    pinned: boolean;
    parent?: string;
    selected: boolean;
};

type NativeTabs = {
    readExistingTabs: () => readonly ExistingTab[];
    hasLeft: (key: string) => boolean;
    forgetTab: (key: string) => void;
};

type CloseRange = "CLOSE_OTHER_TABS" | "CLOSE_TABS_BEFORE" | "CLOSE_TABS_AFTER";
type TabViewRouterFactory = (options: TabViewRouterOptions) => Router<State, Action>;

const TabViewActions = {
    openTab: (name: string, params?: object, options: TabViewOpenOptions = {}): TabViewActionType => ({
        type: "OPEN_TAB",
        payload: { name, params, ...options },
    }),
    closeTab: (key?: string): TabViewActionType => ({ type: "CLOSE_TAB", payload: { key } }),
    closeOtherTabs: (key?: string): TabViewActionType => ({ type: "CLOSE_OTHER_TABS", payload: { key } }),
    closeTabsBefore: (key?: string): TabViewActionType => ({ type: "CLOSE_TABS_BEFORE", payload: { key } }),
    closeTabsAfter: (key?: string): TabViewActionType => ({ type: "CLOSE_TABS_AFTER", payload: { key } }),
    selectTab: (key: string): TabViewActionType => ({ type: "SELECT_TAB", payload: { key } }),
    reorderTab: (key: string, position: number): TabViewActionType => ({
        type: "REORDER_TAB",
        payload: { key, position },
    }),
    pinTab: (key: string, isPinned: boolean): TabViewActionType => ({
        type: "PIN_TAB",
        payload: { key, pinned: isPinned },
    }),
};

const closeRanges: Record<CloseRange, (position: number, target: number) => boolean> = {
    CLOSE_OTHER_TABS: () => true,
    CLOSE_TABS_BEFORE: (position, target) => position < target,
    CLOSE_TABS_AFTER: (position, target) => position > target,
};

const UNSETTLED_ROUTE_NAMES: string[] = [];

const createRouteKey = (name: string): string => `${name}-${crypto.randomUUID()}`;

const mergeParams = (defaults: object | undefined, params: object | undefined): object | undefined =>
    defaults === undefined ? params : { ...defaults, ...params };

const indexOfKey = (routes: readonly Route[], key: string | undefined): number =>
    key === undefined ? -1 : routes.findIndex((route) => route.key === key);

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
const isOpenTab = (action: NavigationAction): action is OpenTabAction => action.type === "OPEN_TAB";
const focusedKey = (state: Pick<State, "routes" | "index">): string | undefined => state.routes[state.index]?.key;

const hasRoute = (state: Pick<State, "routes">, key: string): boolean =>
    state.routes.some((route) => route.key === key);

const withRoutes = (state: State, routes: Route[], focused: string | undefined): State => ({
    ...state,
    routes,
    index: Math.max(indexOfKey(routes, focused), 0),
});

const isDescendantOf = (parents: Record<string, string>, key: string, ancestor: string): boolean => {
    const seen = new Set<string>();
    let current: string | undefined = key;

    while (current !== undefined && !seen.has(current)) {
        if (current === ancestor) {
            return true;
        }

        seen.add(current);
        current = parents[current];
    }

    return false;
};

const pruneParents = (routes: readonly Route[], parents: Record<string, string>): Record<string, string> => {
    const kept: Record<string, string> = {};

    for (const route of routes) {
        let current: string | undefined = route.key;

        while (current !== undefined && !(current in kept)) {
            const parent: string | undefined = parents[current];

            if (parent === undefined) {
                break;
            }

            kept[current] = parent;
            current = parent;
        }
    }

    return kept;
};

const childPosition = (state: State, parent: string): number => {
    let position = state.pinnedKeys.includes(parent) ? state.pinnedKeys.length - 1 : indexOfKey(state.routes, parent);

    for (;;) {
        position += 1;
        const route = state.routes[position];

        if (route === undefined || !isDescendantOf(state.parents, route.key, parent)) {
            return position;
        }
    }
};

const selectAfterClose = (state: State, position: number): Route | undefined => {
    const route = state.routes[position];
    const parent = route === undefined ? undefined : state.parents[route.key];
    const previous = state.routes[position - 1];

    if (parent !== undefined && previous !== undefined) {
        if (isDescendantOf(state.parents, previous.key, parent)) {
            return previous;
        }

        if (state.pinnedKeys.includes(previous.key) && state.pinnedKeys.includes(parent)) {
            return state.routes.find((candidate) => candidate.key === parent) ?? previous;
        }
    }

    return state.routes[position + 1] ?? previous;
};

const replaceRoutes = (state: State, route: Route): State => ({
    ...withRoutes(state, [route], route.key),
    pinnedKeys: [],
    parents: {},
});

const removeRoute = (state: State, key: string, focused: string | undefined): State => {
    const routes = state.routes.filter((route) => route.key !== key);

    return {
        ...withRoutes(state, routes, focused),
        pinnedKeys: state.pinnedKeys.filter((pinned) => pinned !== key),
        parents: pruneParents(routes, state.parents),
    };
};

const closeOne = (state: State, key: string, replacement?: Route): State | null => {
    const position = indexOfKey(state.routes, key);

    if (position === -1) {
        return state;
    }

    if (state.routes.length === 1) {
        return replacement === undefined ? null : replaceRoutes(state, replacement);
    }

    return removeRoute(
        state,
        key,
        focusedKey(state) === key ? selectAfterClose(state, position)?.key : focusedKey(state),
    );
};

const closeMany = (state: State, keys: readonly string[]): State | null => {
    const ordered = [...keys].sort((left, right) => indexOfKey(state.routes, right) - indexOfKey(state.routes, left));
    let next = state;

    for (const key of ordered) {
        const result = closeOne(next, key);

        if (result === null) {
            return null;
        }

        next = result;
    }

    return next;
};

const unpinnedKeys = (state: State, target: number, keep: (position: number, target: number) => boolean): string[] =>
    state.routes
        .filter(
            (route, position) => position !== target && !state.pinnedKeys.includes(route.key) && keep(position, target),
        )
        .map((route) => route.key);

const routeId = (
    { routeGetIdList }: RouterConfigOptions,
    name: string,
    params: object | undefined,
): string | undefined => routeGetIdList[name]?.({ params });

const lastRouteNamed = (routes: readonly Route[], name: string): Route | undefined =>
    routes.findLast((route) => route.name === name);

const routeWithId = (
    routes: readonly Route[],
    name: string,
    id: string,
    config: RouterConfigOptions,
): Route | undefined => routes.findLast((route) => route.name === name && routeId(config, name, route.params) === id);

const focusRoute = (state: State, route: Route, params: object | undefined, shouldSelect: boolean): State => {
    const routes =
        params === route.params
            ? state.routes
            : state.routes.map((candidate) => (candidate === route ? { ...route, params } : candidate));

    const index = shouldSelect ? indexOfKey(routes, route.key) : state.index;

    return routes === state.routes && index === state.index ? state : { ...state, routes, index };
};

const insertionIndex = (
    state: State,
    { position, pinned = false }: OpenPayload,
    parent: string | undefined,
): number => {
    const pinnedCount = state.pinnedKeys.length;

    if (pinned) {
        return clamp(position ?? pinnedCount, 0, pinnedCount);
    }

    if (position !== undefined) {
        return clamp(position, pinnedCount, state.routes.length);
    }

    return parent === undefined ? state.routes.length : childPosition(state, parent);
};

const insertRoute = (state: State, route: Route, payload: OpenPayload): State => {
    const { select, pinned = false } = payload;
    const parent = indexOfKey(state.routes, payload.parent) === -1 ? undefined : payload.parent;
    const index = insertionIndex(state, payload, parent);
    const routes = [...state.routes.slice(0, index), route, ...state.routes.slice(index)];

    return {
        ...withRoutes(state, routes, select === false ? focusedKey(state) : route.key),
        pinnedKeys: pinned
            ? [...state.pinnedKeys.slice(0, index), route.key, ...state.pinnedKeys.slice(index)]
            : state.pinnedKeys,
        parents: parent === undefined ? state.parents : { ...state.parents, [route.key]: parent },
    };
};

const openTab = (
    state: State,
    present: readonly Route[],
    payload: OpenPayload,
    config: RouterConfigOptions,
): Result => {
    const { name, key, select } = payload;
    const { routeNames, routeParamList } = config;

    if (!routeNames.includes(name)) {
        return null;
    }

    const existing = indexOfKey(state.routes, key);

    if (existing !== -1) {
        return select === false ? state : { ...state, index: existing };
    }

    const params = mergeParams(routeParamList[name], payload.params);
    const id = key === undefined ? routeId(config, name, payload.params) : undefined;
    const same = id === undefined ? undefined : routeWithId(present, name, id, config);

    if (same !== undefined) {
        return focusRoute(state, same, params, select !== false);
    }

    const route: Route = {
        key: key ?? createRouteKey(name),
        name,
        params,
        ...(payload.state === undefined ? {} : { state: payload.state }),
    };

    return insertRoute(state, route, payload);
};

const selectTab = (state: State, key: string): State | null => {
    const index = indexOfKey(state.routes, key);

    if (index === -1) {
        return null;
    }

    return index === state.index ? state : { ...state, index };
};

const moveRoute = (state: State, key: string, position: number): State => {
    const route = state.routes.find((candidate) => candidate.key === key);

    if (route === undefined) {
        return state;
    }

    const others = state.routes.filter((candidate) => candidate.key !== key);

    return withRoutes(state, [...others.slice(0, position), route, ...others.slice(position)], focusedKey(state));
};

const reorderTab = (state: State, key: string, position: number): State | null => {
    const from = indexOfKey(state.routes, key);

    if (from === -1) {
        return null;
    }

    const pinnedCount = state.pinnedKeys.length;
    const isPinned = state.pinnedKeys.includes(key);

    const target = isPinned
        ? clamp(position, 0, pinnedCount - 1)
        : clamp(position, pinnedCount, state.routes.length - 1);

    if (target === from) {
        return state;
    }

    const moved = moveRoute(state, key, target);

    return isPinned ? { ...moved, pinnedKeys: moved.routes.slice(0, pinnedCount).map((route) => route.key) } : moved;
};

const pinTab = (state: State, key: string, isPinned: boolean): State | null => {
    if (indexOfKey(state.routes, key) === -1) {
        return null;
    }

    if (state.pinnedKeys.includes(key) === isPinned) {
        return state;
    }

    const pinnedCount = state.pinnedKeys.length;
    const moved = moveRoute(state, key, isPinned ? pinnedCount : pinnedCount - 1);

    return {
        ...moved,
        pinnedKeys: isPinned ? [...state.pinnedKeys, key] : state.pinnedKeys.filter((candidate) => candidate !== key),
    };
};

const navigate = (
    state: State,
    present: readonly Route[],
    payload: { name: string; params?: object; merge?: boolean },
    config: RouterConfigOptions,
): Result => {
    const { name, params, merge } = payload;

    if (!config.routeNames.includes(name)) {
        return null;
    }

    const id = routeId(config, name, params);
    const target = id === undefined ? lastRouteNamed(present, name) : routeWithId(present, name, id, config);

    if (target === undefined) {
        return openTab(state, present, { name, params }, config);
    }

    const next =
        params === undefined
            ? target.params
            : merge === true
              ? { ...target.params, ...params }
              : mergeParams(config.routeParamList[name], params);

    return focusRoute(state, target, next, true);
};

const initialRouteName = (options: TabViewRouterOptions, routeNames: string[]): string => {
    const name =
        options.initialRouteName !== undefined && routeNames.includes(options.initialRouteName)
            ? options.initialRouteName
            : routeNames[0];

    if (name === undefined) {
        throw new Error("A tab view navigator needs at least one screen.");
    }

    return name;
};

const initialRoute = (options: TabViewRouterOptions, { routeNames, routeParamList }: RouterConfigOptions): Route => {
    const name = initialRouteName(options, routeNames);

    return { key: createRouteKey(name), name, params: routeParamList[name] };
};

const initialPlacement = (options: TabViewRouterOptions, config: RouterConfigOptions): Placement => ({
    routes: [initialRoute(options, config)],
    index: 0,
    pinnedKeys: [],
    parents: {},
});

const existingPlacement = (tabs: readonly ExistingTab[], { routeParamList }: RouterConfigOptions): Placement => ({
    routes: tabs.map(({ route }) => ({ ...route, params: mergeParams(routeParamList[route.name], route.params) })),
    index: Math.max(
        tabs.findIndex((tab) => tab.selected),
        0,
    ),
    pinnedKeys: tabs.filter((tab) => tab.pinned).map((tab) => tab.route.key),
    parents: Object.fromEntries(
        tabs.flatMap((tab) =>
            tab.parent !== undefined && tabs.some((candidate) => candidate.route.key === tab.parent)
                ? [[tab.route.key, tab.parent]]
                : [],
        ),
    ),
});

const freshState = (placement: Placement, routeNames: string[]): State => ({
    stale: false,
    type: "tabview",
    key: `tabview-${crypto.randomUUID()}`,
    routeNames,
    ...placement,
});

const replacementTab = (options: TabViewRouterOptions, config: RouterConfigOptions): Route | undefined =>
    options.replaceLastTab === true ? initialRoute(options, config) : undefined;

const withoutLeftTabs = (state: State, hasLeft: NativeTabs["hasLeft"], replacement: Route | undefined): State =>
    state.routes
        .filter((route) => hasLeft(route.key))
        .reduce((next, { key }) => closeOne(next, key, replacement) ?? next, state);

const rehydrate = (
    partialState: PartialState<State> | State,
    options: TabViewRouterOptions,
    config: RouterConfigOptions,
): State => {
    if (partialState.stale === false) {
        return partialState;
    }

    const { routeNames, routeParamList } = config;

    const known = partialState.routes
        .filter((route) => routeNames.includes(route.name))
        .map((route) => ({
            ...route,
            key: route.key ?? createRouteKey(route.name),
            params: mergeParams(routeParamList[route.name], route.params),
        }));

    const pinned = new Set(partialState.pinnedKeys ?? []);
    const pinnedRoutes = known.filter((route) => pinned.has(route.key));
    const routes = [...pinnedRoutes, ...known.filter((route) => !pinned.has(route.key))];

    if (routes.length === 0) {
        return freshState(initialPlacement(options, config), routeNames);
    }

    const focused = known[clamp(partialState.index ?? 0, 0, known.length - 1)]?.key;

    return freshState(
        {
            routes,
            index: Math.max(indexOfKey(routes, focused), 0),
            pinnedKeys: pinnedRoutes.map((route) => route.key),
            parents: pruneParents(routes, partialState.parents ?? {}),
        },
        routeNames,
    );
};

const changeRouteNames = (
    state: State,
    options: TabViewRouterOptions,
    config: RouterConfigOptions & { routeKeyChanges: string[] },
    hasLeft: NativeTabs["hasLeft"],
): State => {
    const { routeNames, routeKeyChanges } = config;
    const present = withoutLeftTabs(state, hasLeft, replacementTab(options, config));

    const routes = present.routes.filter(
        (route) => routeNames.includes(route.name) && !routeKeyChanges.includes(route.name),
    );

    if (routes.length === 0) {
        return { ...state, routeNames, ...initialPlacement(options, config) };
    }

    const keys = new Set(routes.map((route) => route.key));

    return {
        ...withRoutes(present, routes, focusedKey(present)),
        routeNames,
        pinnedKeys: present.pinnedKeys.filter((key) => keys.has(key)),
        parents: pruneParents(routes, present.parents),
    };
};

const closeTab = (
    state: State,
    key: string | undefined,
    replacement: Route | undefined,
    hasLeft: NativeTabs["hasLeft"],
): State | null => {
    const isLeft = replacement === undefined && state.routes.every((route) => hasLeft(route.key));

    return key === undefined || isLeft ? null : closeOne(state, key, replacement);
};

const closeTabs = (state: State, range: CloseRange, key: string | undefined): State | null => {
    const target = indexOfKey(state.routes, key);

    return target === -1 ? state : closeMany(state, unpinnedKeys(state, target, closeRanges[range]));
};

const arrangeTabs = (state: State, action: ArrangeAction): Result => {
    switch (action.type) {
        case "CLOSE_OTHER_TABS":
        case "CLOSE_TABS_BEFORE":
        case "CLOSE_TABS_AFTER":
            return closeTabs(state, action.type, action.payload.key ?? focusedKey(state));
        case "SELECT_TAB":
            return selectTab(state, action.payload.key);
        case "REORDER_TAB":
            return reorderTab(state, action.payload.key, action.payload.position);
        case "PIN_TAB":
            return pinTab(state, action.payload.key, action.payload.pinned);
        case "DROP_LEFT_TABS":
            return { ...state, routeNames: UNSETTLED_ROUTE_NAMES };
        default:
            return BaseRouter.getStateForAction(state, action);
    }
};

const createTabViewRouter =
    ({ readExistingTabs, hasLeft, forgetTab }: NativeTabs): TabViewRouterFactory =>
    (options) => ({
        ...BaseRouter,
        type: "tabview",

        getInitialState(config) {
            const existing = readExistingTabs().filter((tab) => config.routeNames.includes(tab.route.name));

            return existing.length === 0
                ? freshState(initialPlacement(options, config), config.routeNames)
                : freshState(existingPlacement(existing, config), UNSETTLED_ROUTE_NAMES);
        },

        getRehydratedState(partialState, config) {
            return rehydrate(partialState, options, config);
        },

        getStateForRouteNamesChange(state, config) {
            return changeRouteNames(state, options, config, hasLeft);
        },

        getStateForRouteFocus(state, key) {
            return selectTab(state, key) ?? state;
        },

        getStateForAction(state, action, config) {
            const present = state.routes.filter((route) => !hasLeft(route.key));

            switch (action.type) {
                case "OPEN_TAB": {
                    const { key } = action.payload;

                    if (key === undefined || !hasLeft(key)) {
                        return openTab(state, present, action.payload, config);
                    }

                    forgetTab(key);

                    return openTab(removeRoute(state, key, focusedKey(state)), present, action.payload, config);
                }
                case "CLOSE_TAB": {
                    const replacement = replacementTab(options, config);

                    return closeTab(state, action.payload.key ?? focusedKey(state), replacement, hasLeft);
                }
                case "NAVIGATE":
                    return navigate(state, present, action.payload, config);
                default:
                    return arrangeTabs(state, action);
            }
        },

        shouldActionChangeFocus(action) {
            return (
                action.type === "NAVIGATE" ||
                action.type === "SELECT_TAB" ||
                (isOpenTab(action) && action.payload.select !== false)
            );
        },

        actionCreators: TabViewActions,
    });

export { createRouteKey, createTabViewRouter, type ExistingTab, focusedKey, hasRoute, TabViewActions };

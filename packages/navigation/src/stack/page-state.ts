import type { NavigationState, ParamListBase, StackNavigationState } from "@react-navigation/core";
import { useMemo } from "react";
import type { Describe } from "./stack-pages.js";
import type { StackDescriptor, StackDescriptorMap } from "./types.js";
import { requireDescriptor } from "../shared/routes.js";

type StackState = StackNavigationState<ParamListBase>;
type Routes = NavigationState["routes"];

type Presentations = {
    pageState: StackState;
    dialogs: readonly StackDescriptor[];
};

const isModal = (descriptor: StackDescriptor | undefined): boolean => descriptor?.options.presentation === "modal";

/** Returns the routes shown as pages: the ones below the first modal screen that covers another. */
const getPageRoutes = (routes: Routes, descriptors: StackDescriptorMap): Routes => {
    const index = routes.findIndex((route, position) => position > 0 && isModal(descriptors[route.key]));

    return index === -1 ? routes : routes.slice(0, index);
};

const getPresentations = (state: StackState, descriptors: StackDescriptorMap, describe: Describe): Presentations => {
    const routes = getPageRoutes(state.routes, descriptors);
    const preloadedDialogs = state.preloadedRoutes.map((route) => describe(route, true)).filter(isModal);

    const dialogs = [
        ...state.routes.slice(routes.length).map((route) => requireDescriptor(descriptors, route.key)),
        ...preloadedDialogs,
    ];

    if (dialogs.length === 0) {
        return { pageState: state, dialogs };
    }

    const preloadedKeys = preloadedDialogs.map(({ route }) => route.key);

    return {
        pageState: {
            ...state,
            index: Math.min(state.index, routes.length - 1),
            routes,
            preloadedRoutes: state.preloadedRoutes.filter((route) => !preloadedKeys.includes(route.key)),
        },
        dialogs,
    };
};

/** Splits `state` into the state its navigation view shows and the screens presented as dialogs, preloaded ones last. */
const usePresentations = (state: StackState, descriptors: StackDescriptorMap, describe: Describe): Presentations =>
    useMemo(() => getPresentations(state, descriptors, describe), [state, descriptors, describe]);

export { getPageRoutes, usePresentations };

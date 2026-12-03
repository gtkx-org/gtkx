import {
    createNavigationContainerRef,
    createSplitViewNavigator,
    useRootNavigationState,
} from "@gtkx/navigation";

export type RootParamList = {
    Notes: undefined;
    Note: { name: string };
};

export const Split = createSplitViewNavigator<RootParamList>();

export const navigationRef = createNavigationContainerRef<RootParamList>();

type RootNavigatorType = typeof Split;

declare module "@react-navigation/core" {
    interface RootNavigator extends RootNavigatorType {}
}

export const openNote = (name: string): void => {
    navigationRef.navigate("Note", { name });
};

export const openNoteName = (): string | null => {
    const route = navigationRef.isReady()
        ? navigationRef.getCurrentRoute()
        : undefined;

    return route?.name === "Note" ? route.params.name : null;
};

export const closeNoteIfOpen = (name: string): void => {
    if (openNoteName() === name) {
        navigationRef.goBack();
    }
};

export const useOpenNoteName = (): string | null =>
    useRootNavigationState(navigationRef, (state) => {
        const route = state.routes.at(-1);

        return route?.name === "Note" ? (route.params?.name ?? null) : null;
    }) ?? null;

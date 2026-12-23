import { createSplitViewNavigator, useNavigationState } from "@gtkx/navigation";

export type RootParamList = {
    Notes: undefined;
    Note: { name: string };
};

export const Split = createSplitViewNavigator<RootParamList>();

type RootNavigatorType = typeof Split;

declare module "@react-navigation/core" {
    interface RootNavigator extends RootNavigatorType {}
}

export const useOpenNoteName = (): string | null =>
    useNavigationState<RootParamList, string | null>((state) => {
        const route = state.routes[state.index];

        return route?.name === "Note" ? (route.params?.name ?? null) : null;
    });

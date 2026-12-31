import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { AdwDialog } from "@gtkx/jsx/adw";
import { useLatestRef } from "@gtkx/react/internal";
import { StackActions, usePreventRemoveContext } from "@react-navigation/core";
import { useEffect, useLayoutEffect, useReducer, useState } from "react";
import type { TrackDialog } from "./dialog-order.js";
import type { StackDescriptor, StackNavigationHelpers } from "./types.js";
import { OuterEscapeGuard } from "../shared/escape-guard.js";
import { StackPageContent } from "./stack-page-content.js";

type StackDialogProps = {
    descriptor: StackDescriptor;
    previous?: StackDescriptor;
    navigation: StackNavigationHelpers;
    popOnEscape: boolean;
    trackDialog: TrackDialog;
};

const useDialogTransitions = (navigation: StackNavigationHelpers, key: string): void => {
    const navigationRef = useLatestRef(navigation);

    useEffect(() => {
        const emit = (isClosing: boolean): void => {
            const event = { data: { closing: isClosing }, target: key };
            navigationRef.current.emit({ type: "transitionStart", ...event });
            navigationRef.current.emit({ type: "transitionEnd", ...event });
        };

        emit(false);

        return () => {
            emit(true);
        };
    }, [navigationRef, key]);
};

const StackDialog = (props: StackDialogProps): ReactNode => {
    const { descriptor, previous, navigation, popOnEscape, trackDialog } = props;
    const { route, options } = descriptor;
    const { canPop = true, headerBackVisible = true } = options;
    const { preventedRoutes } = usePreventRemoveContext();
    const [presentation, presentAgain] = useReducer((count: number) => count + 1, 0);
    const [dialog, setDialog] = useState<Adw.Dialog | null>(null);
    useDialogTransitions(navigation, route.key);

    useLayoutEffect(
        () => (dialog === null ? undefined : trackDialog(route.key, dialog)),
        [dialog, route.key, trackDialog],
    );

    const pop = (): void => {
        navigation.dispatch({ ...StackActions.pop(), source: route.key, target: navigation.getState().key });
    };

    return (
        <AdwDialog
            key={presentation}
            ref={setDialog}
            controllers={popOnEscape ? null : <OuterEscapeGuard />}
            title={options.title ?? route.name}
            contentWidth={options.contentWidth}
            contentHeight={options.contentHeight}
            followsContentSize={options.followsContentSize}
            canClose={canPop && preventedRoutes[route.key]?.preventRemove !== true}
            onCloseAttempt={() => {
                if (canPop) {
                    pop();
                }
            }}
            onClosed={() => {
                pop();

                if (navigation.getState().routes.some(({ key }) => key === route.key)) {
                    presentAgain();
                }
            }}
        >
            <StackPageContent
                descriptor={descriptor}
                previous={previous}
                showTitleButtons={canPop && headerBackVisible}
                isEscapeKept={!popOnEscape}
            />
        </AdwDialog>
    );
};

export { StackDialog };

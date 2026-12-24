import type { ReactNode } from "react";
import { AdwToolbarView } from "@gtkx/jsx/adw";
import { NavigationProvider } from "@react-navigation/core";
import type { StackDescriptor } from "./types.js";
import { EscapeGuard } from "../shared/escape-guard.js";
import { HeaderBar } from "../shared/header-bar.js";

type StackPageContentProps = {
    descriptor: StackDescriptor;
    previous?: StackDescriptor;
    showTitleButtons?: boolean;
    isEscapeKept?: boolean;
};

const StackPageContent = (props: StackPageContentProps): ReactNode => {
    const { descriptor, previous, showTitleButtons, isEscapeKept = false } = props;
    const { route, options, navigation } = descriptor;

    const back = previous === undefined ? undefined : { title: previous.options.title ?? previous.route.name };

    const topBar =
        options.headerShown === false ? null : (
            <NavigationProvider route={route} navigation={navigation}>
                {options.header === undefined ? (
                    <HeaderBar
                        options={options}
                        showBackButton={options.headerBackVisible ?? true}
                        showTitleButtons={showTitleButtons}
                    />
                ) : (
                    options.header({ route, navigation, options, back })
                )}
            </NavigationProvider>
        );

    return (
        <AdwToolbarView top={topBar} controllers={isEscapeKept ? <EscapeGuard /> : null}>
            {descriptor.render()}
        </AdwToolbarView>
    );
};

export { StackPageContent };

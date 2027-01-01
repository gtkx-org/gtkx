import type { ReactNode } from "react";
import { GtkButton, GtkToggleButton } from "@gtkx/jsx/gtk";
import { createLogger, type Logger } from "@gtkx/utils";
import { DrawerActions } from "@react-navigation/core";
import { future } from "virtual:gtkx-config";
import type { DrawerNavigationHelpers } from "./types.js";
import { useDrawerStatus } from "./drawer-status.js";

type DrawerToggleProps = {
    label: string | undefined;
    navigation: DrawerNavigationHelpers;
};

const log: Logger = createLogger("navigation");
let hasWarned = false;

const warnPlainButton = (): void => {
    if (hasWarned || process.env.NODE_ENV === "production") {
        return;
    }

    hasWarned = true;

    log.warn(
        "The sidebar button of a drawer navigator is a GtkButton. GTKX 3 will make it a GtkToggleButton; set " +
            "future.v3DrawerToggleButton to use one now.",
    );
};

const DrawerToggle = ({ label = "Toggle Sidebar", navigation }: DrawerToggleProps): ReactNode => {
    const isOpen = useDrawerStatus() === "open";

    const props = {
        iconName: "sidebar-show-symbolic",
        tooltipText: label,
        accessibleLabel: label,
        onClicked: () => {
            navigation.dispatch(DrawerActions.toggleDrawer());
        },
    };

    if (future.v3DrawerToggleButton) {
        return <GtkToggleButton {...props} active={isOpen} />;
    }

    warnPlainButton();

    return <GtkButton {...props} />;
};

export { DrawerToggle };

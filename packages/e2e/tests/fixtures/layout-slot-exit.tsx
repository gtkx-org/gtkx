import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow, AdwLayout, AdwLayoutSlot, AdwMultiLayoutView } from "@gtkx/jsx/adw";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { createRoot } from "@gtkx/react";
import { useEffect, useState } from "react";

const Main = () => {
    const [hasPane, setHasPane] = useState(true);

    useEffect(() => {
        const timer = setTimeout(() => {
            if (hasPane) {
                setHasPane(false);
            } else {
                process.stdout.write("slot removed\n");
                process.exit(0);
            }
        }, 200);

        return () => {
            clearTimeout(timer);
        };
    }, [hasPane]);

    return (
        <AdwApplicationWindow>
            <AdwMultiLayoutView paneSlot={<GtkLabel label="Details" />}>
                <AdwLayout name="wide">
                    <GtkBox>{hasPane && <AdwLayoutSlot id="pane" />}</GtkBox>
                </AdwLayout>
            </AdwMultiLayoutView>
        </AdwApplicationWindow>
    );
};

createRoot().render(
    <AdwApplication applicationId="org.gtkx.layoutslotexit" flags={Gio.ApplicationFlags.NON_UNIQUE}>
        <Main />
    </AdwApplication>,
);

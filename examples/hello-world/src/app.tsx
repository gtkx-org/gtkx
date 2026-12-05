import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow, AdwHeaderBar, AdwToolbarView } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { quit, SettingsProvider, useBindSetting } from "@gtkx/react";
import { useState } from "react";
import schema from "../data/com.gtkx.hello-world.gschema.xml";

const Counter = () => {
    const [count, setCount] = useState(0);
    const [window, setWindow] = useState<Adw.ApplicationWindow | null>(null);
    useBindSetting({ schema, key: "window-width", object: window, property: "defaultWidth" });
    useBindSetting({ schema, key: "window-height", object: window, property: "defaultHeight" });

    return (
        <AdwApplicationWindow ref={setWindow} title="Hello GTKX" onCloseRequest={quit}>
            <AdwToolbarView top={<AdwHeaderBar />}>
                <GtkBox
                    orientation={Gtk.Orientation.VERTICAL}
                    spacing={20}
                    marginTop={40}
                    marginBottom={40}
                    marginStart={40}
                    marginEnd={40}
                    valign={Gtk.Align.CENTER}
                    halign={Gtk.Align.CENTER}
                >
                    <GtkLabel cssClasses={["title-1"]} accessibleRole={Gtk.AccessibleRole.HEADING} accessibleLevel={1}>
                        Welcome to GTKX!
                    </GtkLabel>
                    <GtkLabel cssClasses={["title-2"]} accessibleRole={Gtk.AccessibleRole.STATUS}>
                        {`Count: ${String(count)}`}
                    </GtkLabel>
                    <GtkButton
                        label="Increment"
                        onClicked={() => {
                            setCount((c) => c + 1);
                        }}
                        cssClasses={["suggested-action", "pill"]}
                    />
                </GtkBox>
            </AdwToolbarView>
        </AdwApplicationWindow>
    );
};

const App = () => (
    <AdwApplication>
        <SettingsProvider schema={schema}>
            <Counter />
        </SettingsProvider>
    </AdwApplication>
);

export { App };

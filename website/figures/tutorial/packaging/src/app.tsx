import { AdwApplication, AdwStyleManager } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { quit, SettingsProvider, useSetting } from "@gtkx/react";
import { Window } from "./components/window.js";
import { COLOR_SCHEMES, schema } from "./settings.js";

const NotesApplication = () => {
    const [colorScheme] = useSetting(schema, "color-scheme");

    return (
        <AdwApplication
            styleManager={
                <AdwStyleManager
                    colorScheme={COLOR_SCHEMES[colorScheme].value}
                />
            }
            onActivate={(application) =>
                application.getActiveWindow()?.present()
            }
            actionAccels={[
                { detailedActionName: "win.new-note", accels: ["<Control>n"] },
                { detailedActionName: "win.rename-note", accels: ["F2"] },
                {
                    detailedActionName: "win.preview",
                    accels: ["<Control><Shift>p"],
                },
                {
                    detailedActionName: "win.preferences",
                    accels: ["<Control>comma"],
                },
                {
                    detailedActionName: "win.shortcuts",
                    accels: ["<Control>question"],
                },
                { detailedActionName: "app.quit", accels: ["<Control>q"] },
            ]}
            actions={<GSimpleAction name="quit" onActivate={() => quit()} />}
        >
            <Window />
        </AdwApplication>
    );
};

function App() {
    return (
        <SettingsProvider schema={schema}>
            <NotesApplication />
        </SettingsProvider>
    );
}

export { App };

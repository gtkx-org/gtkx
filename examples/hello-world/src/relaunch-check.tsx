import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { createRoot, quit, relaunch } from "@gtkx/react";

const RELAUNCHED = "GTKX_RELAUNCH_CHECK";

const report = () => {
    if (process.env[RELAUNCHED] === undefined) {
        process.stdout.write("launched\n");
        process.env[RELAUNCHED] = "true";
        relaunch();
    } else {
        process.stdout.write("relaunched\n");
        quit();
    }
};

createRoot().render(
    <AdwApplication>
        <AdwApplicationWindow title="Relaunch check" onMap={report} onCloseRequest={quit} />
    </AdwApplication>,
);

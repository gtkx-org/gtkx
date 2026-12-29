import * as Gtk from "@gtkx/gi/gtk";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { createRoot, quit } from "@gtkx/react";
import family from "../data/asset-check.ttf?font";

const report = (window: Gtk.Widget) => {
    const icon = Gtk.IconTheme.getForDisplay(window.getDisplay()).hasIcon("com.gtkx.hello-world");

    const font = PangoCairo.FontMap.getDefault()
        .listFamilies()
        .some((candidate) => candidate.getName() === family);

    process.stdout.write(`${JSON.stringify({ icon, font })}\n`);
};

createRoot().render(
    <AdwApplication>
        <AdwApplicationWindow title="Asset check" onMap={report} onCloseRequest={quit} />
    </AdwApplication>,
);

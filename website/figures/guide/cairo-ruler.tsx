import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkDrawingArea, GtkLabel } from "@gtkx/jsx/gtk";
import { useState } from "react";

export const Ruler = () => {
    const [width, setWidth] = useState(0);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkDrawingArea
                hexpand
                contentHeight={24}
                onResize={setWidth}
                drawFunc={(_area, cr, areaWidth, height) => {
                    for (let x = 0; x < areaWidth; x += 10) {
                        cr.moveTo(x + 0.5, height);
                        cr.lineTo(x + 0.5, x % 100 === 0 ? 0 : height / 2);
                    }
                    cr.stroke();
                }}
            />
            <GtkLabel label={`${width} px`} />
        </GtkBox>
    );
};

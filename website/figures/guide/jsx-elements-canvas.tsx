import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkDrawingArea,
    GtkEventControllerScroll,
    GtkGestureClick,
} from "@gtkx/jsx/gtk";
import { useState } from "react";

type Dot = { x: number; y: number };

export function Canvas() {
    const [dots, setDots] = useState<Dot[]>([]);
    const [zoom, setZoom] = useState(1);

    return (
        <GtkDrawingArea
            contentWidth={400}
            contentHeight={300}
            drawFunc={(area, cr) => {
                Gdk.cairoSetSourceRgba(cr, area.getColor());
                cr.scale(zoom, zoom);
                for (const { x, y } of dots) {
                    cr.arc(x, y, 4, 0, 2 * Math.PI);
                    cr.fill();
                }
            }}
            controllers={
                <>
                    <GtkGestureClick
                        onPressed={(_count, x, y) =>
                            setDots((current) => [
                                ...current,
                                { x: x / zoom, y: y / zoom },
                            ])
                        }
                    />
                    <GtkEventControllerScroll
                        flags={
                            Gtk.EventControllerScrollFlags.VERTICAL |
                            Gtk.EventControllerScrollFlags.DISCRETE
                        }
                        onScroll={(_dx, dy) => {
                            setZoom((current) => current * 1.1 ** -dy);
                            return true;
                        }}
                    />
                </>
            }
        />
    );
}

import * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import { GdkCursor } from "@gtkx/jsx/gdk";
import {
    GtkBox,
    GtkEventControllerKey,
    GtkGestureDrag,
    GtkImage,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { type ReactNode, useRef, useState } from "react";

export function ResizableColumn({ children }: { children: ReactNode }) {
    const [width, setWidth] = useState(240);
    const content = useRef<Gtk.ScrolledWindow>(null);
    const resize = (next: number) => setWidth(Math.max(120, Math.round(next)));

    return (
        <GtkBox>
            <GtkScrolledWindow ref={content} widthRequest={width}>
                {children}
            </GtkScrolledWindow>
            <GtkImage
                iconName="list-drag-handle-symbolic"
                accessibleLabel="Resize column"
                focusable
                cursor={<GdkCursor name="ew-resize" />}
                controllers={
                    <>
                        <GtkGestureDrag
                            onDragUpdate={(offsetX) => {
                                if (content.current)
                                    resize(
                                        content.current.getWidth() + offsetX,
                                    );
                            }}
                        />
                        <GtkEventControllerKey
                            onKeyPressed={(keyval) => {
                                if (keyval === Gdk.KEY_Left) resize(width - 16);
                                else if (keyval === Gdk.KEY_Right)
                                    resize(width + 16);
                                else return false;
                                return true;
                            }}
                        />
                    </>
                }
            />
        </GtkBox>
    );
}

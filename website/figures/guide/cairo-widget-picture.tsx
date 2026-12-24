import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { useState } from "react";

export const drawPicture = (
    paintable: Gtk.WidgetPaintable,
    scale: number,
): Gdk.Texture => {
    const width = paintable.getIntrinsicWidth() * scale;
    const height = paintable.getIntrinsicHeight() * scale;

    const snapshot = new Gtk.Snapshot();
    paintable.snapshot(snapshot, width, height);
    const node = snapshot.toNode();
    const renderer = paintable.getWidget()?.getNative()?.getRenderer();
    if (!node || !renderer) throw new Error("The widget is not on the screen");

    const viewport = new Graphene.Rect().init(0, 0, width, height);
    return renderer.renderTexture(node, viewport);
};

const pictureValue = (paintable: Gtk.WidgetPaintable): GObject.Value => {
    const value = new GObject.Value();
    value.init(Gdk.Texture);
    value.setObject(drawPicture(paintable, 2));
    return value;
};

export const YearCard = ({ notes }: { notes: number }) => {
    const [paintable] = useState(() => new Gtk.WidgetPaintable());

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={12}>
            <GtkBox
                ref={(card) => paintable.setWidget(card)}
                cssClasses={["card"]}
            >
                <GtkLabel label={`${notes} notes this year`} />
            </GtkBox>
            <GtkButton
                label="Copy Picture"
                onClicked={(button) => {
                    button.getClipboard().set(pictureValue(paintable));
                }}
            />
        </GtkBox>
    );
};

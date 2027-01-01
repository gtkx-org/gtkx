import type * as Gtk from "@gtkx/gi/gtk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { defineBehavior, defineElements, mergeElementConfigs } from "@gtkx/react/config";
import { adaptAdjustment } from "./tests/fixtures/adjustment-adapter.js";
import { recordPageSize } from "./tests/fixtures/completion-init.js";
import { listBoxHeaders } from "./tests/fixtures/list-box-headers.js";

export default mergeElementConfigs(
    defineElements({
        GMenuItem: {
            behaviors: [
                defineBehavior<Gio.MenuItem>({
                    attach: (item, child, info) => {
                        if (info.slot === "emblem" && child instanceof Gio.ThemedIcon) {
                            item.setIcon(child);

                            return true;
                        }

                        if (info.slot === "children" && child instanceof Gio.MenuModel) {
                            item.setSubmenu(child);

                            return true;
                        }

                        return undefined;
                    },
                    update: (item, _prev, next) => {
                        const badge = next.badge as { text: string } | undefined;

                        if (badge !== undefined) {
                            item.setAttributeValue("x-badge", GLib.Variant.newString(badge.text));
                        }

                        return ["badge"];
                    },
                }),
            ],
        },
        GtkSourceCompletion: { behaviors: [recordPageSize] },
        GtkxE2eAdjustmentAdapter: { behaviors: [adaptAdjustment] },
        GtkListBox: { behaviors: [listBoxHeaders] },
        GtkWidget: {
            behaviors: [
                {
                    update: (widget: Gtk.Widget, prev, next) => {
                        const name = next.cursorName;

                        if (typeof name === "string" && !Object.is(prev.cursorName, name)) {
                            widget.setCursorFromName(name);
                        }

                        return ["cursorName"];
                    },
                },
            ],
        },
        GtkBox: {
            behaviors: [
                {
                    update: (box: Gtk.Box, prev, next) => {
                        if (Object.is(prev.indexAugmented, next.indexAugmented)) {
                            return ["indexAugmented"];
                        }

                        if (next.indexAugmented === true) {
                            box.addCssClass("index-augmented");
                        } else {
                            box.removeCssClass("index-augmented");
                        }

                        return ["indexAugmented"];
                    },
                },
            ],
        },
        GtkFrame: {
            behaviors: [
                {
                    attach: (frame: Gtk.Frame, child, info) => {
                        if (info.slot !== "labelSlot") {
                            return;
                        }

                        frame.setLabelWidget(child as Gtk.Widget);

                        return true;
                    },
                    detach: (frame: Gtk.Frame, _child, info) => {
                        if (info.slot === "labelSlot") {
                            frame.setLabelWidget(null);
                        }
                    },
                },
            ],
        },
        GtkAspectFrame: {
            behaviors: [
                {
                    attach: (frame: Gtk.AspectFrame, child, info) => {
                        if (info.slot !== "children") {
                            return;
                        }

                        frame.addCssClass("app-claimed-children");
                        frame.setChild(child as Gtk.Widget);

                        return true;
                    },
                    detach: (frame: Gtk.AspectFrame, _child, info) => {
                        if (info.slot === "children") {
                            frame.setChild((info.remaining.at(-1) as Gtk.Widget | undefined) ?? null);
                        }
                    },
                },
            ],
        },
    }),
    defineElements({
        GtkFrame: {
            behaviors: [
                defineBehavior<Gtk.Frame>({
                    update: (frame, prev, next) => {
                        if (!Object.is(prev.customTooltip, next.customTooltip)) {
                            frame.setTooltipText((next.customTooltip as string | null | undefined) ?? null);
                        }

                        return ["customTooltip"];
                    },
                }),
            ],
        },
    }),
);

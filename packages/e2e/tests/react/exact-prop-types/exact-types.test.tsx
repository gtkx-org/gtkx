import type { Object as GObject } from "@gtkx/gi/gobject";
import type { GtkViewportProps } from "@gtkx/jsx/gtk";
import type { NativeInstance } from "@gtkx/runtime";
import type { ReactElement } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { useBindSetting } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { describe, expectTypeOf, it } from "vitest";
import appSchema from "../../fixtures/com.gtkx.test.useSetting.gschema.xml";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3ExactPropTypes: true;
    }
}

const useEnumKeyForEnum = (view: Gtk.TextView) =>
    useBindSetting({ schema: appSchema, key: "wrap-mode", object: view, property: "wrapMode" });

const useIntegerKeyForEnum = (view: Gtk.TextView) =>
    // @ts-expect-error an integer key does not bind to an enum property
    useBindSetting({ schema: appSchema, key: "count", object: view, property: "wrapMode" });

describe("types under future.v3ExactPropTypes", () => {
    it("give a behavior's hooks the values other than elements that a prop takes", () => {
        defineBehavior<Gtk.Viewport, GtkViewportProps>({
            create: (props) => {
                expectTypeOf(props.hadjustment).toEqualTypeOf<NativeInstance<Gtk.Adjustment> | null | undefined>();

                return new Gtk.Viewport(props);
            },
            constructOnly: ["hadjustment"],
            update: (viewport, prev, { hadjustment, children }) => {
                expectTypeOf(prev.hadjustment).toEqualTypeOf<NativeInstance<Gtk.Adjustment> | null | undefined>();
                expectTypeOf(children).toEqualTypeOf<GtkViewportProps["children"]>();
                viewport.setHadjustment(hadjustment ?? null);

                return ["hadjustment"];
            },
            committed: (_viewport, { hadjustment }) => {
                expectTypeOf(hadjustment).toEqualTypeOf<NativeInstance<Gtk.Adjustment> | null | undefined>();
            },
        });
    });

    it("give a behavior's hooks an object for a prop that takes only an element", () => {
        type BadgeProps = { badge?: ReactElement; count?: number };

        defineBehavior<Gtk.Frame, BadgeProps>({
            create: ({ badge, count }) => {
                expectTypeOf(badge).toEqualTypeOf<GObject | undefined>();
                expectTypeOf(count).toEqualTypeOf<number | undefined>();

                return new Gtk.Frame({ child: badge instanceof Gtk.Widget ? badge : null });
            },
            constructOnly: ["badge"],
        });

        defineBehavior<Gtk.Frame, BadgeProps>({
            // @ts-expect-error the hook receives the object built from the element
            create: (_props: BadgeProps) => new Gtk.Frame(),
        });
    });

    it("let useBindSetting bind an enum property only to a key that GSettings can bind to it", () => {
        expectTypeOf(useEnumKeyForEnum).toBeFunction();
        expectTypeOf(useIntegerKeyForEnum).toBeFunction();
    });
});

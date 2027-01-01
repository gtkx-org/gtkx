import * as Gio from "@gtkx/gi/gio";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render, screen } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { findAccessiblePath, openAccessibilityBus } from "../helpers/accessibility-bus.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const NULL_REFERENCE = ["", "/org/a11y/atspi/null"];
const HYPERLINK = "org.a11y.atspi.Hyperlink";

const HYPERLINK_XML = `<node>
  <interface name="org.a11y.atspi.Hyperlink">
    <method name="GetObject">
      <arg type="i" name="index" direction="in"/>
      <arg type="(so)" name="object" direction="out"/>
    </method>
  </interface>
</node>`;

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe.runIf(future.v3UseGlitter)("the link of a label", () => {
    it("has no object once its label is gone", async () => {
        const { bus, application } = await openAccessibilityBus();

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel name="label" useMarkup label='<a href="https://gtkx.dev">GTKX</a>' />
            </GtkBox>,
        );

        const { name } = await application;
        const path = await findAccessiblePath({ bus, name }, "link");
        const hyperlink = await Gio.createDBusProxy(bus, name, path ?? "", HYPERLINK_XML, HYPERLINK);
        const link = screen.getByName("label").getFirstAccessibleChild();
        const label = finalizationWitness(screen.getByName("label"));
        await expect(hyperlink.GetObject(0)).resolves.not.toEqual(NULL_REFERENCE);
        await rerender(<GtkBox />);
        await gcUntil(() => !isNativeHandleAlive(label));
        expect(isNativeHandleAlive(label)).toBe(false);
        await expect(hyperlink.GetObject(0)).resolves.toEqual(NULL_REFERENCE);
        expect(link?.getAccessibleParent()).toBeNull();
    });
});

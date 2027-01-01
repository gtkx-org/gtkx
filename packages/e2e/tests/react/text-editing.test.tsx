import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkText, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render, screen, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { getBufferText } from "../helpers/buffer-text.js";
import { frames } from "../helpers/frames.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const getClipboard = (): Gdk.Clipboard => {
    const display = Gdk.Display.getDefault();

    if (display === null) {
        throw new Error("There is no display");
    }

    return display.getClipboard();
};

describe.runIf(future.v3UseGlitter)("a paste without text", () => {
    it("lets go of the text field", async () => {
        getClipboard().setContent(null);
        const { rerender } = await render(<GtkText name="text" />);
        screen.getByName("text").activateAction("clipboard.paste", null);
        const witness = finalizationWitness(screen.getByName("text"));
        await rerender(null);
        await gcUntil(() => !isNativeHandleAlive(witness));
        expect(isNativeHandleAlive(witness)).toBe(false);
    });

    it("leaves the next paste at the cursor of a text buffer", async () => {
        const clipboard = getClipboard();
        const buffer = new Gtk.TextBuffer({ text: "start middle" });
        buffer.placeCursor(buffer.getEndIter());
        clipboard.set("");
        buffer.pasteClipboard(clipboard, buffer.getStartIter(), true);

        await waitFor(() => {
            expect(buffer.getMark("gtk_paste_point_override")).toBeNull();
        });

        clipboard.set(" end");
        buffer.pasteClipboard(clipboard, null, true);

        await waitFor(() => {
            expect(getBufferText(buffer)).toBe("start middle end");
        });
    });
});

describe.runIf(future.v3UseGlitter)("a long selection in a text view", () => {
    it("reaches the input method without a warning", async () => {
        const buffer = <GtkTextBuffer text={"word ".repeat(2000)} />;
        await render(<GtkTextView name="view" imModule="wayland" buffer={buffer} />);
        const view = screen.getByName("view", { as: Gtk.TextView });
        view.grabFocus();
        await frames(view, 2);

        const criticals = await collectCriticals(async () => {
            view.emit("select-all", true);
            await frames(view, 2);
        });

        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("a GtkTextTag", () => {
    it("tells whether it sets where sentences are", () => {
        const tag = new Gtk.TextTag({ sentence: true });
        expect(tag).toHaveObjectProperty("sentenceSet", true);
        expect(tag).toHaveObjectProperty("wordSet", false);
    });
});

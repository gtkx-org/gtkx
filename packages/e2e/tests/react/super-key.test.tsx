import * as Gdk from "@gtkx/gi/gdk";
import { GtkButton, GtkEventControllerKey } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

describe.runIf(future.v3UseGlitter)("a key pressed with Super", () => {
    it("matches the shortcut with Super", async () => {
        const matches: unknown[] = [];

        await render(
            <GtkButton
                label="Record"
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(_keyval, _keycode, _state, controller) => {
                            const event = controller.getCurrentEvent();

                            if (event instanceof Gdk.KeyEvent) {
                                matches.push(event.getMatch());
                            }

                            return false;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByText("Record"), "{Super>}l{/Super}");
        expect(matches.at(-1)).toEqual([true, Gdk.KEY_l, Gdk.ModifierType.SUPER_MASK]);
    });
});

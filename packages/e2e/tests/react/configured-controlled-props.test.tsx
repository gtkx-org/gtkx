/// <reference types="@gtkx/react/env" />
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkScaleButton } from "@gtkx/jsx/gtk";
import { render, userEvent } from "@gtkx/testing";
import { createRef, type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";

// The workspace's binding store is generated from gtkx.config.base.ts, so it lacks the default prop that codegen
// gives a project declaring the controlled prop in its own config, as gtkx.controlled-props.config.ts does.
declare module "@gtkx/jsx/gtk" {
    interface GtkScaleButtonProps {
        defaultValue?: number | undefined;
    }
}

const buttonRef = createRef<Gtk.ScaleButton>();

const mounted = <T,>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const raiseOneStep = (): Promise<void> => userEvent.scroll(mounted(buttonRef), { y: -1 });

describe("a controlled prop declared in gtkx.config.ts", () => {
    it("starts at its default value and keeps the user's change when the element renders again", async () => {
        const { rerender } = await render(<GtkScaleButton ref={buttonRef} defaultValue={40} />);
        expect(mounted(buttonRef).getValue()).toBe(40);
        await raiseOneStep();
        await rerender(<GtkScaleButton ref={buttonRef} defaultValue={40} />);
        expect(mounted(buttonRef).getValue()).toBe(42);
    });

    it("returns to its rendered value when the handler ignores the user's change", async () => {
        await render(<GtkScaleButton ref={buttonRef} value={40} onValueChanged={() => undefined} />);
        await raiseOneStep();
        expect(mounted(buttonRef).getValue()).toBe(40);
    });

    it("keeps the user's change when the handler renders it", async () => {
        const Volume = (): ReactNode => {
            const [value, setValue] = useState(40);

            return <GtkScaleButton ref={buttonRef} value={value} onValueChanged={setValue} />;
        };

        await render(<Volume />);
        await raiseOneStep();
        expect(mounted(buttonRef).getValue()).toBe(42);
    });
});

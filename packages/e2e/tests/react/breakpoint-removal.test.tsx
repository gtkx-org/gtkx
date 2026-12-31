import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { AdwBreakpoint, AdwBreakpointBin } from "@gtkx/jsx/adw";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { expect, it, vi } from "vitest";

type Handlers = { onApply: () => void; onUnapply: () => void };

const breakpoint = (handlers: Handlers): ReactNode => (
    <AdwBreakpoint key="narrow" condition={Adw.BreakpointCondition.parse("min-width: 1px")} {...handlers} />
);

const bin = (breakpoints: ReactNode): ReactNode => (
    <AdwBreakpointBin widthRequest={100} heightRequest={100} breakpoints={breakpoints}>
        <GtkLabel label="Part" />
    </AdwBreakpointBin>
);

it.each<[string, (handlers: Handlers) => ReactNode, ReactNode]>([
    ["its bin", (handlers) => <GtkBox>{bin(breakpoint(handlers))}</GtkBox>, <GtkBox key="box" />],
    ["a parent of its bin", (handlers) => <GtkBox>{bin(breakpoint(handlers))}</GtkBox>, null],
    ["the breakpoint alone", (handlers) => bin(breakpoint(handlers)), bin(null)],
])("does not call onUnapply of a breakpoint when a render removes %s", async (_name, shown, removed) => {
    const handlers = { onApply: vi.fn(), onUnapply: vi.fn() };
    const { rerender } = await render(shown(handlers));
    await waitFor(() => expect(handlers.onApply).toHaveBeenCalled());
    await rerender(removed);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(handlers.onUnapply).not.toHaveBeenCalled();
});

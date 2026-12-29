import { t } from "@gtkx/runtime/internal";
import { expect, it, vi } from "vitest";

it("binds no command until it is first called", async () => {
    const bound: string[] = [];
    const bind = t.bind;
    const fn = t.fn;

    const binds = vi.spyOn(t, "bind").mockImplementation((library, symbol, args, returns) => {
        bound.push(symbol);

        return bind(library, symbol, args, returns);
    });

    const fns = vi.spyOn(t, "fn").mockImplementation((library, symbol, spec) => {
        if (typeof spec !== "function") {
            bound.push(symbol);

            return fn(library, symbol, spec);
        }

        return fn(library, symbol, () => {
            bound.push(symbol);

            return spec();
        });
    });

    const gl = await import("../src/index.js");
    expect(bound).toEqual([]);
    gl.getError();
    gl.getError();
    expect(bound).toEqual(["glGetError"]);
    binds.mockRestore();
    fns.mockRestore();
});

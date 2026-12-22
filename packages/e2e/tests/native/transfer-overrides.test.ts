import * as GObject from "@gtkx/gi/gobject";
import { expect, test } from "vitest";

test("gives a string value its own copy of each string it takes ownership of", () => {
    const value = new GObject.Value();
    value.init(GObject.TYPE_STRING);
    value.setStringTakeOwnership("first");
    value.setStringTakeOwnership("second");

    expect(value.getString()).toBe("second");
    value.unset();
});

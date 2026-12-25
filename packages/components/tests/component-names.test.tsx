import { ColumnView, ComboRow, DropDown, GridView, ListView, ParameterAction, StatefulAction } from "@gtkx/components";
import { expect, it } from "vitest";

it.each(Object.entries({ ColumnView, ComboRow, DropDown, GridView, ListView, ParameterAction, StatefulAction }))(
    "shows %s under its own name in React DevTools",
    (name, component) => {
        expect(component.name).toBe(name);
    },
);

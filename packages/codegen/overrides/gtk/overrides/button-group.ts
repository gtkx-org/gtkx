import { Value } from "@gtkx/gi/gobject";
import { propertyWriteStart } from "@gtkx/runtime/internal";
import { CheckButton, ToggleButton } from "../gtk.js";

type GroupMethods<T> = { setGroup: (this: T, group: T | null) => void };
type GroupedButtonClass<T> = (abstract new (...args: never[]) => T) & { prototype: GroupMethods<T> };

function leaveGroupBeforeJoining<T extends CheckButton | ToggleButton>(cls: GroupedButtonClass<T>): void {
    const { setGroup } = cls.prototype;

    const leaveFor = (button: T, group: unknown): void => {
        if (group instanceof cls && group !== button) {
            setGroup.call(button, null);
        }
    };

    cls.prototype.setGroup = function (group): void {
        leaveFor(this, group);
        setGroup.call(this, group);
    };

    Object.defineProperty(cls.prototype, propertyWriteStart, {
        value: function (this: T, propertyName: string, value: unknown): void {
            if (propertyName === "group") {
                leaveFor(this, value instanceof Value ? value.getObject() : value);
            }
        },
    });
}

/* TODO: Leave the old group first until supported GTK does so when a button joins another one.
 * https://github.com/gtkx-org/gtkx/issues/4159
 */
leaveGroupBeforeJoining(CheckButton);
leaveGroupBeforeJoining(ToggleButton);

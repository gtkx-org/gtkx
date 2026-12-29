import type * as Gtk from "@gtkx/gi/gtk";

const paintedAfter = <T>(widget: Gtk.Widget, act: () => void, read: () => T): Promise<T> => {
    const { promise, resolve } = Promise.withResolvers<T>();

    widget.getFrameClock()?.once("after-paint", () => {
        resolve(read());
    });

    act();

    return promise;
};

export { paintedAfter };

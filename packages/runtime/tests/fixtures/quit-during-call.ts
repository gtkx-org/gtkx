import * as Gio from "@gtkx/gi/gio";
import { keepAlive, quit } from "@gtkx/runtime";
import { getHandle, isNativeHandleAlive, t } from "@gtkx/runtime/internal";

keepAlive(true);
const sort = t.bind(
    "libgio-2.0.so.0",
    "g_list_store_sort",
    [t.object(), t.callback([t.object(), t.object(), t.buffer], t.int32, { hasUserData: true, userDataIndex: 2 })],
    t.void,
);
const list = Gio.ListStore.new(Gio.SimpleAction);
list.append(Gio.SimpleAction.new("first", null));
list.append(Gio.SimpleAction.new("second", null));
const handle = getHandle(list);
let duringCall: boolean | undefined;

sort(handle, () => {
    quit();
    duringCall = isNativeHandleAlive(handle);

    return 0;
});
process.stdout.write(JSON.stringify({ duringCall, afterCall: isNativeHandleAlive(handle) }));

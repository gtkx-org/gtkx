import * as Gio from "@gtkx/gi/gio";
import { keepAlive, once } from "@gtkx/runtime";

const COUNTER_XML = `<node>
  <interface name="com.example.Counter">
    <method name="Increment">
      <arg type="u" name="step" direction="in"/>
      <arg type="u" name="value" direction="out"/>
    </method>
    <property name="Value" type="u" access="read"/>
  </interface>
</node>`;

const [busName = ""] = process.argv.slice(2);

keepAlive(true);
const connection = await Gio.busGet(Gio.BusType.SESSION);
const counter = await Gio.createDBusProxy(
    connection,
    busName,
    "/com/example/Counter",
    COUNTER_XML,
    "com.example.Counter",
);
const changed = once(counter, "g-properties-changed");
const value = await counter.Increment(4);
await changed;
process.stdout.write(JSON.stringify({ value, cached: counter.Value }));
keepAlive(false);

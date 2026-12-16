/**
 * Run by Bun from `smoke-bun-deno.ts`: loads the GObject bindings, lets wrappers be collected as
 * `future.v3CollectWrappers` does, and prints how JavaScriptCore then stores a new array.
 */
import "@gtkx/gi/gobject";
import { collectWrappers } from "@gtkx/runtime/internal";
import { describe } from "bun:jsc";

collectWrappers();
process.stdout.write(`${describe([1, 2, 3])}\n`);

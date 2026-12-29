import "@gtkx/gi/gobject";
import { collectWrappers } from "@gtkx/runtime/internal";
import { describe } from "bun:jsc";

collectWrappers();
process.stdout.write(`${describe([1, 2, 3])}\n`);

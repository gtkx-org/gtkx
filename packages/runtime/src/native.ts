import { init } from "@gtkx/native";
import { dirname } from "node:path";
import packageManifest from "../package.json" with { type: "json" };

type RuntimeCopy = { directory: string; version: string };

const DISPATCH_BUDGET_MS = 4;
const EVALUATED_KEY = Symbol.for("gtkx:runtime");
const loaded: RuntimeCopy = { directory: dirname(import.meta.dirname), version: packageManifest.version };

const isRuntimeCopy = (value: unknown): value is RuntimeCopy =>
    typeof value === "object" && value !== null && "directory" in value && "version" in value;

const describeCopy = (copy: unknown): string =>
    isRuntimeCopy(copy) ? `${copy.version} from ${copy.directory}` : "an earlier release";

const duplicateMessage = (first: unknown, second: RuntimeCopy): string =>
    isRuntimeCopy(first) && first.directory === second.directory
        ? `@gtkx/runtime ${describeCopy(second)} was evaluated a second time in this process, so GTKX code loaded ` +
          "from now on would not share its widgets, signals and types with the first evaluation. In Vitest this " +
          "happens when a test calls vi.resetModules() and then imports GTKX code again; keep module-level state " +
          "behind a function or a prop instead. It also happens when an installed package imports GTKX without " +
          "listing a GTKX package in its dependencies or peerDependencies."
        : `Two copies of @gtkx/runtime were loaded in this process: ${describeCopy(first)}, then ` +
          `${describeCopy(second)}. GTKX code loaded through the second would not share its widgets, signals and ` +
          "types with the first. This usually means that a linked package resolves GTKX from its own " +
          "node_modules, or that GTKX packages are on different versions. Move every GTKX package to one " +
          "version with gtkx upgrade, and install a library from its packed tarball or a workspace instead of " +
          "linking a checkout that has its own node_modules.";

if (Reflect.has(globalThis, EVALUATED_KEY)) {
    throw new Error(duplicateMessage(Reflect.get(globalThis, EVALUATED_KEY), loaded));
}

const textBuffer: Uint8Array<SharedArrayBuffer> = init(DISPATCH_BUDGET_MS);

Reflect.set(globalThis, EVALUATED_KEY, loaded);

export * from "@gtkx/native";
export { textBuffer };
export {
    bind,
    bindFunctionPointer,
    bindVfunc,
    call,
    resolveFunction,
    resolveFunctionOptional,
} from "./native-bindings.js";
export type { BoundCall, BindVfuncOptions, CallSignature } from "./native-bindings.js";

import type { WrapperClass } from "@gtkx/runtime";
import { wrapApplicationConstructor } from "../../gio/overrides/application.js";
import { type $Application, Application as GeneratedApplication } from "../adw.js";

interface Application extends GeneratedApplication {}

/** The Adwaita application class, with GJS-compatible construction and asynchronous execution. */
const Application: WrapperClass<
    typeof $Application,
    Application,
    {
        /** `new Adw.Application(props)` creates an instance and sets the properties that `props` gives. */
        new (...args: ConstructorParameters<typeof $Application>): Application;
    }
> = wrapApplicationConstructor(GeneratedApplication);

export { Application };

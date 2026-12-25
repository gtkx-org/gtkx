import * as GLib from "@gtkx/gi/glib";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { createRoot, type MainOption, quit, relaunch, useApplication } from "@gtkx/react";
import { type ReactNode, useEffect } from "react";

const RELAUNCHED = "GTKX_TEST_RELAUNCHED";
const isRelaunched = process.env[RELAUNCHED] !== undefined;
const mainOptions: MainOption[] = [
    { longName: "profile", arg: GLib.OptionArg.STRING, argDescription: "NAME", description: "Open a profile" },
];

const Launch = ({ shown }: { shown: string }): ReactNode => {
    const application = useApplication();

    useEffect(() => {
        const launch = {
            shown,
            pid: process.pid,
            nodeArgs: process.execArgv,
            args: process.argv.slice(2),
            isPrimary: application.getIsRegistered() && !application.getIsRemote(),
        };
        process.stdout.write(`${JSON.stringify(launch)}\n`);

        if (isRelaunched) {
            quit();
        } else {
            process.env[RELAUNCHED] = "true";
            relaunch();
            relaunch();
        }
    }, [application, shown]);

    return null;
};

createRoot().render(
    <AdwApplication
        applicationId="org.gtkx.relaunch"
        mainOptions={mainOptions}
        startupChildren={isRelaunched ? null : <Launch shown="service" />}
    >
        <AdwApplicationWindow>
            <Launch shown="window" />
        </AdwApplicationWindow>
    </AdwApplication>,
);

import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import type * as Gtk from "@gtkx/gi/gtk";
import { GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkApplication, GtkApplicationWindow, GtkGLArea } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef, useLayoutEffect, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { createAppIdFactory } from "../helpers/unique-name.js";

const NON_UNIQUE = Gio.ApplicationFlags.NON_UNIQUE;
const HANDLES_OPEN = NON_UNIQUE | Gio.ApplicationFlags.HANDLES_OPEN;
const uniqueAppId = createAppIdFactory("org.gtkx.e2e.setup");

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");
    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const createActionGroup = (name: string): Gio.SimpleActionGroup => {
    const group = new Gio.SimpleActionGroup();
    group.addAction(new Gio.SimpleAction({ name }));

    return group;
};

const actionGroupElement = (name: string): ReactNode => (
    <GSimpleActionGroup
        key={name}
        ref={(group) => {
            group?.addAction(new Gio.SimpleAction({ name }));
        }}
    />
);

const renderApplication = async (initial: object) => {
    const application = createRef<Gtk.Application>();
    const tree = (props: object, title: string): ReactNode => (
        <GtkApplication ref={application} applicationId="org.gtkx.e2e.setup" flags={NON_UNIQUE} {...props}>
            <GtkApplicationWindow title={title} />
        </GtkApplication>
    );
    const { rerender } = await render(tree(initial, "Board"), { container: rootElement });

    return { application, change: (props: object) => collectCriticals(() => rerender(tree(props, "Archive"))) };
};

const windowTitles = ({ current }: { current: Gtk.Application | null }): (string | null)[] | undefined =>
    current?.getWindows().map((window) => window.getTitle());

describe("a prop that an application takes only before it is registered", () => {
    it.each([
        { prop: "applicationId", value: "org.gtkx.e2e.setup.first", next: "org.gtkx.e2e.setup.second" },
        { prop: "applicationId", value: "org.gtkx.e2e.setup.first", next: undefined },
        { prop: "flags", value: NON_UNIQUE, next: HANDLES_OPEN },
        { prop: "version", value: "1.0", next: "2.0" },
    ])("keeps its value with a warning when $prop becomes $next", async ({ prop, value, next }) => {
        const { application, change } = await renderApplication({ [prop]: value });
        const stderr = observeStderr();

        expect(await change({ [prop]: next })).toEqual([]);
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(application.current).toHaveObjectProperty(prop, value);
        expect(windowTitles(application)).toEqual(["Archive"]);
    });

    it.each([
        { given: "a group", actionGroup: createActionGroup },
        { given: "an element", actionGroup: actionGroupElement },
    ])("keeps its actionGroup when $given takes its place", async ({ actionGroup }) => {
        const { application, change } = await renderApplication({ actionGroup: actionGroup("first") });
        const stderr = observeStderr();

        expect(await change({ actionGroup: actionGroup("second") })).toEqual([]);
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(application.current?.hasAction("first")).toBe(true);
        expect(application.current?.hasAction("second")).toBe(false);
    });

    it.each([
        { prop: "flags", value: HANDLES_OPEN },
        { prop: "version", value: "1.0" },
    ])("keeps its value without a warning when $prop is removed", async ({ prop, value }) => {
        const { application, change } = await renderApplication({ [prop]: value });
        const stderr = observeStderr();

        expect(await change({ [prop]: undefined })).toEqual([]);
        expect(stderr).not.toHaveBeenCalled();
        expect(application.current).toHaveObjectProperty(prop, value);
    });

    it("keeps its actionGroup when the element that gave it is removed", async () => {
        const { application, change } = await renderApplication({ actionGroup: actionGroupElement("first") });

        expect(await change({})).toEqual([]);
        expect(application.current?.hasAction("first")).toBe(true);
    });

    it.each([
        { change: "removed", next: undefined },
        { change: "set to null", next: null },
    ])("keeps its actionGroup when it is $change before the application starts", async ({ next }) => {
        const first = createActionGroup("first");
        const application = createRef<Gtk.Application>();
        const App = (): ReactNode => {
            const [actionGroup, setActionGroup] = useState<Gio.ActionGroup | null | undefined>(first);
            useLayoutEffect(() => {
                setActionGroup(next);
            }, []);

            return (
                <GtkApplication
                    ref={application}
                    applicationId={uniqueAppId()}
                    flags={NON_UNIQUE}
                    actionGroup={actionGroup}
                >
                    <GtkApplicationWindow />
                </GtkApplication>
            );
        };

        expect(await collectCriticals(async () => void (await render(<App />, { container: rootElement })))).toEqual(
            [],
        );
        expect(application.current?.getIsRegistered()).toBe(true);
        expect(application.current?.hasAction("first")).toBe(true);
    });

    it("gives no warning when applicationId returns to the ID the application has", async () => {
        const applicationId = uniqueAppId();
        const application = createRef<Gtk.Application>();
        const tree = (id: string | null): ReactNode => (
            <GtkApplication ref={application} applicationId={id} flags={NON_UNIQUE}>
                <GtkApplicationWindow />
            </GtkApplication>
        );
        const { rerender } = await render(tree(applicationId), { container: rootElement });
        const stderr = observeStderr();

        await rerender(tree(null));
        await rerender(tree(applicationId));

        expect(stderr).not.toHaveBeenCalled();
        expect(application.current?.getApplicationId()).toBe(applicationId);
    });

    it("takes an applicationId that changes before the application starts", async () => {
        const applicationId = uniqueAppId();
        const application = createRef<Gtk.Application>();
        const App = (): ReactNode => {
            const [id, setId] = useState(uniqueAppId);
            useLayoutEffect(() => {
                setId(applicationId);
            }, []);

            return (
                <GtkApplication ref={application} applicationId={id} flags={NON_UNIQUE}>
                    <GtkApplicationWindow />
                </GtkApplication>
            );
        };

        await render(<App />, { container: rootElement });

        expect(application.current?.getIsRegistered()).toBe(true);
        expect(application.current?.getApplicationId()).toBe(applicationId);
    });
});

describe("a prop that a GL area takes only before it is realized", () => {
    it.each([
        { prop: "allowedApis", value: Gdk.GLAPI.GL, next: Gdk.GLAPI.GLES },
        { prop: "useEs", value: true, next: false },
    ])("keeps its value with a warning when $prop changes", async ({ prop, value, next }) => {
        const area = createRef<Gtk.GLArea>();
        const { rerender } = await render(<GtkGLArea ref={area} {...{ [prop]: value }} />);
        expect(area.current?.getRealized()).toBe(true);
        const stderr = observeStderr();

        const criticals = await collectCriticals(() => rerender(<GtkGLArea ref={area} {...{ [prop]: next }} />));

        expect(criticals).toEqual([]);
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(area.current).toHaveObjectProperty(prop, value);
    });

    it("gives no warning when the area it mounts chooses another API than useEs asks for", async () => {
        const stderr = observeStderr();

        expect(await collectCriticals(async () => void (await render(<GtkGLArea useEs={false} />)))).toEqual([]);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("takes an allowedApis that changes before the area is shown", async () => {
        const area = createRef<Gtk.GLArea>();
        const { rerender } = await render(<GtkGLArea ref={area} visible={false} allowedApis={Gdk.GLAPI.GL} />);

        await rerender(<GtkGLArea ref={area} visible={false} allowedApis={Gdk.GLAPI.GLES} />);

        expect(area.current?.getAllowedApis()).toBe(Gdk.GLAPI.GLES);
    });
});

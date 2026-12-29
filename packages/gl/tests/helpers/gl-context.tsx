import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { GtkGLArea } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { expect } from "vitest";

type Outcome<T> = { result: T } | null;

const inGlContext = async <T,>(work: () => T, allowedApis: Gdk.GLAPI = Gdk.GLAPI.GL): Promise<T> => {
    const outcome: { current: Outcome<T> } = { current: null };

    await render(
        <GtkGLArea
            vexpand
            allowedApis={allowedApis}
            onRender={() => {
                outcome.current ??= { result: work() };

                return true;
            }}
        />,
    );

    await waitFor(() => {
        expect(outcome.current).not.toBeNull();
    });

    if (outcome.current === null) {
        throw new Error("expected the GL area to have rendered");
    }

    return outcome.current.result;
};

const errorFrom = (call: () => unknown): unknown => {
    try {
        call();
    } catch (error) {
        return error;
    }

    return undefined;
};

const compile = (type: number, source: string): number => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, 1, [source], null);
    gl.compileShader(shader);

    return shader;
};

const link = (...shaders: number[]): number => {
    const program = gl.createProgram();

    for (const shader of shaders) {
        gl.attachShader(program, shader);
    }

    gl.linkProgram(program);

    for (const shader of shaders) {
        gl.deleteShader(shader);
    }

    return program;
};

export { inGlContext, errorFrom, compile, link };

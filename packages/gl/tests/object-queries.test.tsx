import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { compile, inGlContext, link } from "./helpers/gl-context.js";

const DESKTOP_HEADER = "#version 400 core\n";
const EMBEDDED_HEADER = "#version 300 es\nprecision highp float;\nprecision highp int;\n";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL, DESKTOP_HEADER],
    ["OpenGL ES", Gdk.GLAPI.GLES, EMBEDDED_HEADER],
] as const;

const FRAGMENT_SOURCE = `uniform float glow;
uniform vec3 tint;
uniform mat2x3 skew;
uniform mat4 view;
uniform float weights[2];
uniform ivec2 grid;
uniform uint mask;
uniform sampler2D image;
out vec4 color;

void main() {
    vec4 shade = view * vec4(tint + skew * vec2(glow), weights[0] + weights[1]);
    color = shade + texture(image, vec2(grid)) + float(mask);
}`;

const linkFragment = (header: string, source: string): number =>
    link(
        compile(gl.VERTEX_SHADER, `${header}void main() { gl_Position = vec4(0.0); }`),
        compile(gl.FRAGMENT_SHADER, `${header}${source}`),
    );

const uniformType = (program: number, name: string): number | undefined => {
    const count = gl.getProgramiv(program, gl.ACTIVE_UNIFORMS);

    return Array.from({ length: count }, (_, index) => gl.getActiveUniform(program, index, 64)).find((uniform) =>
        uniform.includes(name),
    )?.[2];
};

describe.each(APIS)("object queries on %s", (_, allowedApis, header) => {
    it("reads as many values as the type of a uniform has", async () => {
        const values = await inGlContext(() => {
            const program = linkFragment(header, FRAGMENT_SOURCE);
            const at = (name: string): number => gl.getUniformLocation(program, name);
            gl.useProgram(program);
            gl.uniform1f(at("glow"), 0.75);
            gl.uniform3f(at("tint"), 0, 1, -0.5);
            gl.uniformMatrix2x3fv(at("skew"), 1, false, [1, 2, 3, 4, 5, 6]);
            gl.uniform1fv(at("weights"), 2, [0.25, 0.5]);
            gl.uniform2i(at("grid"), -7, 0);
            gl.uniform1ui(at("mask"), 0xff_ff_ff_ff);
            gl.uniform1i(at("image"), 3);

            const result = {
                glow: gl.getUniformfv(program, at("glow")),
                tint: gl.getUniformfv(program, at("tint")),
                skew: gl.getUniformfv(program, at("skew")),
                view: gl.getUniformfv(program, at("view")),
                weight: gl.getUniformfv(program, at("weights[1]")),
                grid: gl.getUniformiv(program, at("grid")),
                image: gl.getUniformiv(program, at("image")),
                mask: gl.getUniformuiv(program, at("mask")),
                error: gl.getError(),
            };

            gl.useProgram(0);
            gl.deleteProgram(program);

            return result;
        }, allowedApis);

        expect(values).toEqual({
            glow: [0.75],
            tint: [0, 1, -0.5],
            skew: [1, 2, 3, 4, 5, 6],
            view: new Array(16).fill(0),
            weight: [0.5],
            grid: [-7, 0],
            image: [3],
            mask: [0xff_ff_ff_ff],
            error: gl.NO_ERROR,
        });
    });

    it("reads no value where the program has no uniform", async () => {
        const result = await inGlContext(() => {
            const program = linkFragment(header, FRAGMENT_SOURCE);
            const missing = gl.getUniformfv(program, gl.getUniformLocation(program, "missing"));
            gl.deleteProgram(program);

            return { missing, error: gl.getError() };
        }, allowedApis);

        expect(result).toEqual({ missing: [], error: gl.INVALID_OPERATION });
    });

    it("names the type of a matrix that is not square", async () => {
        const type = await inGlContext(() => {
            const program = linkFragment(header, FRAGMENT_SOURCE);
            const skew = uniformType(program, "skew");
            gl.deleteProgram(program);

            return skew;
        }, allowedApis);

        expect(type).toBe(gl.FLOAT_MAT2x3);
    });

    it("reads the parameters of the bound texture and of a sampler", async () => {
        const values = await inGlContext(() => {
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 5, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, 2.5);
            const sampler = gl.genSampler();
            gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.samplerParameterf(sampler, gl.TEXTURE_MIN_LOD, 1.5);

            const result = {
                filter: gl.getTexParameteriv(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER),
                maxLod: gl.getTexParameterfv(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD),
                width: gl.getTexLevelParameteriv(gl.TEXTURE_2D, 0, gl.TEXTURE_WIDTH),
                height: gl.getTexLevelParameterfv(gl.TEXTURE_2D, 0, gl.TEXTURE_HEIGHT),
                wrap: gl.getSamplerParameteriv(sampler, gl.TEXTURE_WRAP_S),
                minLod: gl.getSamplerParameterfv(sampler, gl.TEXTURE_MIN_LOD),
                error: gl.getError(),
            };

            gl.deleteSampler(sampler);
            gl.deleteTexture(texture);

            return result;
        }, allowedApis);

        expect(values).toEqual({
            filter: gl.LINEAR,
            maxLod: 2.5,
            width: 5,
            height: 3,
            wrap: gl.CLAMP_TO_EDGE,
            minLod: 1.5,
            error: gl.NO_ERROR,
        });
    });
});

describe("object queries that only desktop OpenGL has", () => {
    it("reads the values that the shader gives its uniforms", async () => {
        const values = await inGlContext(() => {
            const program = linkFragment(
                DESKTOP_HEADER,
                "uniform float glow = 0.75;\nuniform dvec2 range = dvec2(0.1lf, 2.0lf);\nout vec4 color;\n" +
                    "void main() { color = vec4(glow, vec2(range), 1.0); }",
            );

            const result = {
                glow: gl.getUniformfv(program, gl.getUniformLocation(program, "glow")),
                range: gl.getUniformdv(program, gl.getUniformLocation(program, "range")),
                error: gl.getError(),
            };

            gl.deleteProgram(program);

            return result;
        });

        expect(values).toEqual({ glow: [0.75], range: [0.1, 2], error: gl.NO_ERROR });
    });

    it("returns the first value of a texture or sampler parameter that has several", async () => {
        const values = await inGlContext(() => {
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteriv(gl.TEXTURE_2D, gl.TEXTURE_SWIZZLE_RGBA, [gl.BLUE, gl.GREEN, gl.RED, gl.ALPHA]);
            gl.texParameterIiv(gl.TEXTURE_2D, gl.TEXTURE_BORDER_COLOR, [-4, 3, 2, 1]);
            const sampler = gl.genSampler();
            gl.samplerParameterIuiv(sampler, gl.TEXTURE_BORDER_COLOR, [9, 8, 7, 6]);

            const result = {
                swizzle: gl.getTexParameteriv(gl.TEXTURE_2D, gl.TEXTURE_SWIZZLE_RGBA),
                textureBorder: gl.getTexParameterIiv(gl.TEXTURE_2D, gl.TEXTURE_BORDER_COLOR),
                samplerBorder: gl.getSamplerParameterIuiv(sampler, gl.TEXTURE_BORDER_COLOR),
                error: gl.getError(),
            };

            gl.deleteSampler(sampler);
            gl.deleteTexture(texture);

            return result;
        });

        expect(values).toEqual({ swizzle: gl.BLUE, textureBorder: -4, samplerBorder: 9, error: gl.NO_ERROR });
    });
});

describe("constants of matrices that are not square", () => {
    const sizes = ["2x3", "2x4", "3x2", "3x4", "4x2", "4x3"];
    const names = ["FLOAT_MAT", "DOUBLE_MAT"].flatMap((prefix) => sizes.map((size) => prefix + size));

    it.each(names)("has %s under its OpenGL name and under the deprecated one", (name) => {
        const value: unknown = Reflect.get(gl, name);
        expect(value).toBeTypeOf("number");
        expect(Reflect.get(gl, name.toUpperCase())).toBe(value);
    });
});

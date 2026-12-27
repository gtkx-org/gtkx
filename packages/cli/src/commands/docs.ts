import { mergeOmittedProps, resolveLibraries } from "@gtkx/codegen";
import { readBuiltinElementsForDocs, resolveProjectGirPath, writeDocs } from "@gtkx/codegen/internal";
import { loadConfig } from "@gtkx/config";
import { mergeControlledProps } from "@gtkx/config/elements";
import {
    LIBRARY_APPLICATION_ID,
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveElementProps,
    resolveFuture,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { info, isPathInside } from "@gtkx/utils";
import { defineCommand } from "citty";
import { resolve } from "node:path";
import { cwdArg, resolveCwd } from "../internal/entry-arg.js";

const docs = defineCommand({
    meta: {
        name: "docs",
        description:
            "Generate markdown reference pages for the JSX elements of the GIR libraries declared in gtkx.config.ts",
    },
    args: {
        out: {
            type: "string",
            description:
                "Output directory for the generated markdown pages, below the project root. It must be empty " +
                "or hold an earlier `gtkx docs` run, whose pages are replaced",
            default: "docs/reference",
        },
        "base-path": {
            type: "string",
            description: "URL base path used for links between generated pages",
            default: "/reference",
        },
        force: {
            type: "boolean",
            description:
                "Regenerate even when the pages are up to date with the GIR libraries, the base path, " +
                "and the element props the project configures",
            default: false,
        },
        ...cwdArg,
    },
    async run({ args }) {
        const cwd = resolveCwd(args);
        const { config } = await loadConfig(cwd, { defaultApplicationId: LIBRARY_APPLICATION_ID });

        if (config.codegen === false) {
            throw new Error(
                "codegen is disabled for this project, so there are no GIR libraries to document. " +
                    "Remove `codegen: false` from gtkx.config.ts to use `gtkx docs`.",
            );
        }

        const girPath = await resolveProjectGirPath(config, cwd);

        if (girPath.length === 0) {
            throw new Error(
                "No GIR search paths available. Install gobject-introspection " +
                    "(Linux: `sudo dnf install gobject-introspection-devel` or " +
                    "`sudo apt install libgirepository1.0-dev`), or set `girPath` in gtkx.config.ts.",
            );
        }

        const libraries = resolveLibraries(config.libraries);
        const startedAt = Date.now();
        const outDir = resolveOutDir(cwd, args.out);
        const builtin = await readBuiltinElementsForDocs();

        const { isRegenerated, namespaces } = writeDocs({
            libraries,
            girPath,
            outDir,
            resolveFrom: cwd,
            basePath: args["base-path"],
            props: { ...builtin.props, ...resolveElementProps(config.elements, cwd) },
            acceptedChildTypes: { ...builtin.acceptedChildTypes, ...resolveAcceptedChildTypes(config.elements) },
            omittedProps: mergeOmittedProps(builtin.omittedProps, resolveOmittedProps(config.elements)),
            lazyElements: [...builtin.lazyElements, ...resolveLazyElements(config.elements)],
            controlledProps: mergeControlledProps(builtin.controlledProps, resolveControlledProps(config.elements)),
            future: resolveFuture(config),
            isForced: args.force,
        });

        if (!isRegenerated) {
            info(`docs: pages in ${outDir} are up to date`);

            return;
        }

        const count = namespaces.reduce((total, namespace) => total + namespace.elements.length, 0);

        info(
            `docs: wrote ${String(count)} element pages across ${String(namespaces.length)} namespaces ` +
                `to ${outDir} in ${String(Date.now() - startedAt)}ms`,
        );
    },
});

const outDirReason = (cwd: string, out: string, outDir: string): string => {
    if (out.trim() === "") {
        return "it was empty, which is the project root itself";
    }

    if (outDir === cwd) {
        return "it is the project root itself";
    }

    return `${outDir} is outside it`;
};

const resolveOutDir = (cwd: string, out: string): string => {
    const outDir = out.trim() === "" ? cwd : resolve(cwd, out);

    if (isPathInside(cwd, outDir)) {
        return outDir;
    }

    throw new Error(
        `--out must name a directory below the project root ${cwd}, and ${outDirReason(cwd, out, outDir)}. ` +
            "Pass a path such as --out=docs/reference.",
    );
};

export { docs };

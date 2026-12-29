import { execFileSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { collectExecutedCoverage, keyFor } from "./native-fixtures-executed.js";
import { auditNativeFixtureOmissions } from "./native-fixtures-omissions.js";
import {
    getShapeVocabulary,
    needsReleaseCheck,
    releaseExclusions,
    shapeExclusions,
    shapePositions,
    withoutElements,
} from "./native-fixtures-shapes.js";

const tests = join(import.meta.dirname, "../native");
const directory = join(tests, "../../../../build/native-tests/coverage");
const suites = globSync("**/*.test.ts", { cwd: tests, exclude: ["**/node_modules/**"] }).sort();

const reports = globSync("**/*.test.ts.json", { cwd: directory })
    .map((name) => name.slice(0, -5))
    .sort();

const unavailable = {
    GIMarshallingTests: [
        {
            reason: "Abstract record with no upstream constructor, factory or function returning an instance.",
            members: ["NotSimpleStruct.get:pointer"],
        },
        {
            reason: "Abstract union with no upstream constructor, factory or function returning an instance.",
            members: [
                "UnregisteredUnion.get:long",
                "UnregisteredUnion.set:long",
                "UnregisteredUnion.get:size",
                "UnregisteredUnion.set:size",
            ],
        },
    ],
    Regress: [
        {
            reason: "Native reference-count bookkeeping; arbitrary mutation invalidates object lifetime.",
            members: ["TestBoxedC.set:refcount"],
        },
    ],
};

const omissions = {
    GIMarshallingTests: [
        "gi_marshalling_tests_array_in_nonzero_nonlen",
        "gi_marshalling_tests_enum_out_uninitialized",
        "gi_marshalling_tests_no_type_flags_out_uninitialized",
        "gi_marshalling_tests_object_method_int8_arg_and_out_callee",
        "gi_marshalling_tests_object_method_variant_array_in",
        "gi_marshalling_tests_pointer_in_return",
        "Object::method_int8_arg_and_out_callee",
    ],
    Regress: [
        "regress_annotation_custom_destroy",
        "regress_annotation_object_compute_sum",
        "regress_annotation_object_in",
        "regress_annotation_object_use_buffer",
        "regress_annotation_object_with_voidp",
        "regress_foo_dbus_data_method",
        "regress_foo_object_various",
        "regress_introspectable_via_alias",
        "AnnotationObject::doc-empty-arg-parsing",
        "AnnotationObject::function-property",
        "FooObject::signal",
    ],
};

const diagnosticOnly = {
    GIMarshallingTests: ["Object.method:fullIn"],
    Regress: [
        "Regress.function:fooAsyncReadyCallback",
        "Regress.function:fooDestroyNotifyCallback",
        "Regress.function:fooTestConstCharParam",
        "Regress.function:fooTestConstCharRetval",
        "Regress.function:fooTestConstStructParam",
        "Regress.function:fooTestConstStructRetval",
        "Regress.function:fooTestUnsignedType",
        "Regress.function:setAbortOnError",
        "FooBUnion.method:getContainedType",
    ],
};

const positionFor = (cell: string) => cell.slice(0, cell.indexOf(" "));

const summarize = (namespace: keyof typeof coverage) => ({
    generated: coverage[namespace].generated,
    executed: coverage[namespace].executed,
    unavailable: unavailable[namespace],
    diagnosticOnly: diagnosticOnly[namespace],
});

if (JSON.stringify(suites) !== JSON.stringify(reports)) {
    throw new Error(
        "Native coverage requires fresh reports from every suite. Run pnpm exec nx run @gtkx/native:test-asan --skip-nx-cache without filters.",
    );
}

const coverage = collectExecutedCoverage(directory);

for (const namespace of ["GIMarshallingTests", "Regress"] as const) {
    const entry = coverage[namespace];
    const excluded = new Set(unavailable[namespace].flatMap((group) => group.members));
    const missing = entry.remaining.map(keyFor);
    const gaps = missing.filter((key) => !excluded.has(key));
    const obsolete = [...excluded].filter((key) => !missing.includes(key));
    const untestedDiagnostics = diagnosticOnly[namespace].filter((key) => entry.evidence[key] === undefined);

    if (gaps.length > 0 || obsolete.length > 0 || untestedDiagnostics.length > 0) {
        throw new Error(
            JSON.stringify({ namespace, untested: gaps, obsoleteExclusions: obsolete, untestedDiagnostics }, null, 4),
        );
    }

    console.info(
        `${namespace}: ${entry.executed}/${entry.generated} generated APIs executed; ${excluded.size} documented exclusions.`,
    );
}

const recorded = suites.map(
    (suite) =>
        JSON.parse(readFileSync(join(directory, `${suite}.shapes.json`), "utf8")) as {
            exercised: string[];
            released: string[];
        },
);

const exercised = new Set(recorded.flatMap((suite) => suite.exercised));
const released = new Set(recorded.flatMap((suite) => suite.released));
const reached = new Set([...exercised].map(withoutElements));
const excluded = shapeExclusions.flatMap((group) => group.cells);
const unreleasable = releaseExclusions.flatMap((group) => group.cells);
const documented = [...reached, ...excluded];

const handed = new Set(
    documented.flatMap((cell) =>
        (shapePositions[positionFor(cell)] ?? []).map(
            (direction) => `${cell.slice(cell.indexOf(" ") + 1)} ${direction}`,
        ),
    ),
);

const directions = [...new Set(Object.values(shapePositions).flat())];
const vocabulary = getShapeVocabulary();

const shapeGaps = {
    unknownPositions: [...new Set([...exercised].map(positionFor))].filter((position) => !(position in shapePositions)),
    unexercisedPositions: Object.keys(shapePositions).filter(
        (position) => !documented.some((cell) => positionFor(cell) === position),
    ),
    untestedShapes: [...vocabulary]
        .flatMap((shape) => directions.map((direction) => `${shape} ${direction}`))
        .filter((shape) => !handed.has(shape)),
    coveredExclusions: excluded.filter((cell) => exercised.has(cell) || reached.has(cell)),
    unreleasedShapes: [...exercised].filter(
        (cell) => needsReleaseCheck(cell) && !released.has(cell) && !unreleasable.includes(cell),
    ),
    staleReleaseExclusions: unreleasable.filter((cell) => released.has(cell) || !exercised.has(cell)),
};

if (Object.values(shapeGaps).some((gap) => gap.length > 0)) {
    throw new Error(JSON.stringify(shapeGaps, null, 4));
}

console.info(
    `Shapes: ${exercised.size} cells exercised in ${Object.keys(shapePositions).length} positions; ${vocabulary.size} generated kinds and transfers in both directions; ${excluded.length} documented exclusions; ${unreleasable.length} documented release exclusions.`,
);

const upstreamSurface = auditNativeFixtureOmissions(join(tests, "../../../.."));

for (const namespace of upstreamSurface) {
    const omitted = [
        ...namespace.omittedCallables.map((callable) => callable.symbol),
        ...[...namespace.omittedSignals, ...namespace.omittedProperties, ...namespace.omittedVirtualMethods].map(
            (member) => `${member.owner}::${member.name}`,
        ),
    ];

    const documented = omissions[namespace.namespace];

    if (omitted.some((key) => !documented.includes(key)) || documented.some((key) => !omitted.includes(key))) {
        throw new Error(`Upstream GIR declarations lost generated bindings: ${JSON.stringify(namespace, null, 4)}`);
    }
}

const inventory = {
    upstream: "https://github.com/GNOME/gobject-introspection-tests",
    revision: "5987255086f59ca271a3a0aa53fbbb15b189be65",
    refresh:
        "Run pnpm exec nx run @gtkx/native:test-asan --skip-nx-cache without filters, then pnpm exec tsx packages/e2e/tests/helpers/native-fixtures-coverage.ts --write",
    methodology:
        "V8 precise execution coverage of generated namespace functions, concrete constructors, class/interface methods and each getter/setter, matched by receiver and source range. Native tests assert their upstream contracts under ASan with per-test LSan. This measures generated callable coverage, not C branch coverage. The raw GIR audit independently requires bindings for every introspectable callable, signal, property access mode and virtual method, except the callables, signals, properties and virtual methods that pass a native address, such as the address of a number or array whose extent GIR does not declare, or the address of a pointer where GIR declares the value, and the callables that require a record no application can construct or obtain, which bindings omit; lifecycle-only vfuncs require metadata but have no generated call proxy. Declarations disabled by the upstream scanner are listed separately. Signal contracts are asserted separately by the signal and property suites. diagnosticOnly entries assert missing upstream C symbols; they do not execute a native implementation.",
    evidence: "build/native-tests/coverage/inventory.json",
    suites,
    upstreamSurface,
    namespaces: {
        GIMarshallingTests: summarize("GIMarshallingTests"),
        Regress: summarize("Regress"),
    },
    shapes: [...exercised].sort(),
};

const snapshot = join(tests, "coverage-inventory.json");
const serialized = `${JSON.stringify(inventory, null, 4)}\n`;

writeFileSync(join(directory, "inventory.json"), `${JSON.stringify(coverage, null, 4)}\n`);

if (process.argv.includes("--write")) {
    writeFileSync(snapshot, serialized);
    execFileSync("pnpm", ["exec", "oxfmt", "--write", snapshot], { cwd: join(tests, "../../../..") });
} else {
    const recorded = JSON.parse(readFileSync(snapshot, "utf8")) as typeof inventory;

    if (!isDeepStrictEqual(recorded, inventory)) {
        throw new Error(
            `Native coverage inventory changed. Review it, then run pnpm exec tsx packages/e2e/tests/helpers/native-fixtures-coverage.ts --write. ${JSON.stringify(
                {
                    unexercisedShapes: recorded.shapes.filter((cell) => !exercised.has(cell)),
                    newShapes: inventory.shapes.filter((cell) => !recorded.shapes.includes(cell)),
                },
                null,
                4,
            )}`,
        );
    }
}

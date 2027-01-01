type TestingPublicModule = typeof import("@gtkx/testing");
type TestingInternalModule = typeof import("@gtkx/testing/internal");

type TestingModule = TestingPublicModule &
    Pick<
        TestingInternalModule,
        | "buildRoleMatcher"
        | "exposedAccessibles"
        | "getPointerTarget"
        | "getTypeTag"
        | "getWidgetAccessibleDescription"
        | "getWidgetAccessibleName"
        | "getWidgetMaskedText"
        | "getWidgetStates"
        | "isUncaughtError"
        | "isUsageError"
        | "isWidgetValueMatch"
        | "owningWidget"
        | "prettyAccessibleWidget"
        | "readAccessibleNumber"
        | "readMaskedText"
        | "userEventReports"
    >;

type TestingModuleLoader = () => Promise<TestingModule>;

function mergeTestingModule(publicApi: TestingPublicModule, internals: TestingInternalModule): TestingModule {
    return {
        ...publicApi,
        buildRoleMatcher: internals.buildRoleMatcher,
        exposedAccessibles: internals.exposedAccessibles,
        getPointerTarget: internals.getPointerTarget,
        getTypeTag: internals.getTypeTag,
        getWidgetAccessibleDescription: internals.getWidgetAccessibleDescription,
        getWidgetAccessibleName: internals.getWidgetAccessibleName,
        getWidgetMaskedText: internals.getWidgetMaskedText,
        getWidgetStates: internals.getWidgetStates,
        isUncaughtError: internals.isUncaughtError,
        isUsageError: internals.isUsageError,
        isWidgetValueMatch: internals.isWidgetValueMatch,
        owningWidget: internals.owningWidget,
        prettyAccessibleWidget: internals.prettyAccessibleWidget,
        readAccessibleNumber: internals.readAccessibleNumber,
        readMaskedText: internals.readMaskedText,
        userEventReports: internals.userEventReports,
    };
}

function missingTestingPackageError(cause: unknown): Error {
    return new Error(
        "@gtkx/testing is not installed, install it to enable MCP widget interactions: " +
            `pnpm add -D @gtkx/testing (import failed: ${String(cause)})`,
        { cause },
    );
}

function cacheTestingModule(loader: TestingModuleLoader): TestingModuleLoader {
    let loading: Promise<TestingModule> | null = null;

    return () => {
        loading ??= loader().catch((error: unknown) => {
            throw missingTestingPackageError(error);
        });

        return loading;
    };
}

export {
    cacheTestingModule,
    mergeTestingModule,
    type TestingInternalModule,
    type TestingModule,
    type TestingModuleLoader,
    type TestingPublicModule,
};

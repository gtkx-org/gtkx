import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Comment, Converter, ReflectionKind } from "typedoc";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));

const removeInvalidDefault = (context, reflection) => {
    if (!reflection.kindOf(ReflectionKind.Property) || reflection.defaultValue === undefined) {
        return;
    }

    const symbol = context.getSymbolFromReflection(reflection);
    const initializer = symbol?.getDeclarations()?.[0]?.initializer;

    if (!symbol || !initializer) {
        return;
    }

    const initializerType = context.checker.getTypeAtLocation(initializer);
    const propertyType = context.checker.getTypeOfSymbol(symbol);

    if (!context.checker.isTypeAssignableTo(initializerType, propertyType)) {
        delete reflection.defaultValue;
    }
};

const resolveDeclarationSource = (source) => {
    if (!/\.d\.[cm]?ts$/.test(source.fullFileName)) {
        return;
    }

    try {
        const mapUrl = pathToFileURL(`${source.fullFileName}.map`);
        const payload = JSON.parse(readFileSync(mapUrl, "utf8"));
        const origin = new SourceMap(payload).findOrigin(source.line, source.character + 1);

        if (
            typeof origin.fileName !== "string" ||
            !Number.isSafeInteger(origin.lineNumber) ||
            origin.lineNumber < 1 ||
            !Number.isSafeInteger(origin.columnNumber) ||
            origin.columnNumber < 1
        ) {
            return;
        }

        const sourceRoot = payload.sourceRoot ? new URL(payload.sourceRoot.replace(/\/?$/, "/"), mapUrl) : mapUrl;
        const fileName = fileURLToPath(new URL(origin.fileName, sourceRoot));

        if (existsSync(fileName)) {
            source.fullFileName = fileName;
            source.line = origin.lineNumber;
            source.character = origin.columnNumber - 1;
        }
    } catch {
        return;
    }
};

const formatSource = (source, app) => {
    resolveDeclarationSource(source);
    source.fileName = relative(root, source.fullFileName).split(sep).join("/");
    source.url = app.repositories?.getURL(source.fullFileName, source.line);

    return source;
};

const isGeneratedBinding = (declaration) => declaration.getSourceFile().fileName.split(/[\\/]/).includes(".gtkx");

const removeInheritedBindingMembers = (context) => {
    const inherited = Object.values(context.project.reflections).filter(
        (reflection) =>
            reflection.kindOf(ReflectionKind.ClassMember) &&
            reflection.inheritedFrom !== undefined &&
            context.getSymbolFromReflection(reflection)?.getDeclarations()?.every(isGeneratedBinding),
    );

    for (const reflection of inherited) {
        context.project.removeReflection(reflection);
    }
};

const isPackageReexport = (statement) =>
    ts.isExportDeclaration(statement) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    !statement.moduleSpecifier.text.startsWith(".");

const reexports = (context, statement, reflection) => {
    if (statement.exportClause !== undefined) {
        return (
            ts.isNamedExports(statement.exportClause) &&
            statement.exportClause.elements.some((element) => element.name.text === reflection.name)
        );
    }

    const target = context.checker.getSymbolAtLocation(statement.moduleSpecifier);
    const exported = target && context.checker.getExportsOfModule(target).find(({ name }) => name === reflection.name);

    return (
        exported !== undefined && context.resolveAliasedSymbol(exported) === context.getSymbolFromReflection(reflection)
    );
};

const findReexportNote = (context, reflection) => {
    if (!reflection.parent?.kindOf(ReflectionKind.Project | ReflectionKind.Module)) {
        return;
    }

    const source = context.getSymbolFromReflection(reflection.parent)?.declarations?.find(ts.isSourceFile);

    const statement = source?.statements.find(
        (candidate) => isPackageReexport(candidate) && reexports(context, candidate, reflection),
    );

    return statement && context.getNodeComment(statement, false);
};

const isNote = (comment, note) =>
    comment !== undefined && Comment.combineDisplayParts(comment.summary) === Comment.combineDisplayParts(note.summary);

const addNote = (reflection, note) => {
    const target = reflection.kindOf(ReflectionKind.Function) ? reflection.signatures[0] : reflection;

    if (target.comment) {
        target.comment.summary.push({ kind: "text", text: "\n\n" }, ...Comment.cloneDisplayParts(note.summary));
    } else {
        target.comment = note.clone();
    }
};

const documentPackageReexports = (app) => {
    const notes = new Map();

    app.converter.on(Converter.EVENT_CREATE_DECLARATION, (context, reflection) => {
        const note = findReexportNote(context, reflection);

        if (note) {
            if (isNote(reflection.comment, note)) {
                reflection.comment = undefined;
            }

            notes.set(reflection, note);
        }
    });

    app.converter.on(Converter.EVENT_RESOLVE_END, () => {
        for (const [reflection, note] of notes) {
            addNote(reflection, note);
        }

        notes.clear();
    });
};

const nameDestructuredParameters = (context) => {
    for (const parameter of context.project.getReflectionsByKind(ReflectionKind.Parameter)) {
        if (parameter.name === "__namedParameters") {
            parameter.name = /Options$/.test(parameter.type?.name ?? "") ? "options" : "props";
        }
    }
};

const load = (app) => {
    app.converter.on(Converter.EVENT_CREATE_DECLARATION, removeInvalidDefault);
    app.converter.on(Converter.EVENT_RESOLVE_BEGIN, removeInheritedBindingMembers);
    app.converter.on(Converter.EVENT_RESOLVE_END, nameDestructuredParameters);
    documentPackageReexports(app);

    app.converter.on(Converter.EVENT_RESOLVE_END, (context) => {
        for (const reflection of Object.values(context.project.reflections)) {
            const sources = reflection.sources?.filter(
                (source) => !source.fullFileName.split(/[\\/]/).includes("node_modules"),
            );

            if (sources?.length) {
                reflection.sources = sources.map((source) => formatSource(source, app));
            } else {
                delete reflection.sources;
            }
        }
    });
};

export { load };

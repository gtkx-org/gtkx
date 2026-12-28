/// <reference types="@gtkx/react/env" />

import { t } from "@gtkx/runtime/internal";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { translationDomain } from "virtual:gtkx-config";

const LIBC = "libc.so.6";
const LC_MESSAGES = 5;

const setLocale = t.bind(LIBC, "setlocale", [t.int32, t.string()], t.string());
const bindTextDomain = t.bind(
    LIBC,
    "bindtextdomain",
    [t.string(), t.string()],
    t.string(),
);

const startupLanguage = process.env.LANGUAGE;
const localeDirs: string[] = [];

const selectMessages = (locale: string): void => {
    if (typeof setLocale(LC_MESSAGES, locale) !== "string") {
        throw new Error(`The ${locale || "startup"} locale is not installed`);
    }
};

export function translateMessages(
    catalog: string,
    language: string,
    locale: string,
): void {
    const localeDir = mkdtempSync(join(tmpdir(), "gtkx-figures-locale-"));
    localeDirs.push(localeDir);
    const messages = join(localeDir, language, "LC_MESSAGES");
    mkdirSync(messages, { recursive: true });
    execFileSync("msgfmt", [
        "--check",
        "-o",
        join(messages, `${translationDomain}.mo`),
        catalog,
    ]);
    bindTextDomain(translationDomain, localeDir);
    process.env.LANGUAGE = language;
    selectMessages(locale);
}

export function restoreMessages(): void {
    if (startupLanguage === undefined) {
        delete process.env.LANGUAGE;
    } else {
        process.env.LANGUAGE = startupLanguage;
    }
    selectMessages("");
    for (const localeDir of localeDirs.splice(0)) {
        rmSync(localeDir, { recursive: true, force: true });
    }
}

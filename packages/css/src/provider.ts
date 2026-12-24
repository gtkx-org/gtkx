import type { Logger } from "@gtkx/utils";
import { type Display, DisplayManager } from "@gtkx/gi/gdk";
import { checkVersion, CssProvider, Settings, STYLE_PROVIDER_PRIORITY_APPLICATION, StyleContext } from "@gtkx/gi/gtk";
import { Input } from "postcss";

type ProviderOptions = { priority: number; followsPreferences: boolean };
type RuleLoader = (rules: string[]) => void;
type LoadedRule = { css: string; firstLine: number; warnings: Set<string> };

const REDUCED_MOTION_MINOR = 22;

const DEFAULT_OPTIONS: ProviderOptions = {
    priority: STYLE_PROVIDER_PRIORITY_APPLICATION,
    followsPreferences: true,
};

const hasReducedMotion = (): boolean => checkVersion(4, REDUCED_MOTION_MINOR, 0) === null;

const applyPreferences = (provider: CssProvider, settings: Settings): void => {
    provider.prefersColorScheme = settings.gtkInterfaceColorScheme;
    provider.prefersContrast = settings.gtkInterfaceContrast;

    if (hasReducedMotion()) {
        provider.prefersReducedMotion = settings.gtkInterfaceReducedMotion;
    }
};

const followSystemPreferences = (provider: CssProvider, display: Display): void => {
    const settings = Settings.getForDisplay(display);

    const sync = (): void => {
        applyPreferences(provider, settings);
    };

    sync();
    settings.on("notify::gtk-interface-color-scheme", sync);
    settings.on("notify::gtk-interface-contrast", sync);

    if (hasReducedMotion()) {
        settings.on("notify::gtk-interface-reduced-motion", sync);
    }
};

const registerProviderForDefaultDisplay = (options?: Partial<ProviderOptions>): CssProvider => {
    const { priority, followsPreferences } = { ...DEFAULT_OPTIONS, ...options };
    const provider = new CssProvider();
    const manager = DisplayManager.get();

    const attach = (display: Display): void => {
        StyleContext.addProviderForDisplay(display, provider, priority);

        if (followsPreferences) {
            followSystemPreferences(provider, display);
        }
    };

    const initialDisplay = manager.getDefaultDisplay();

    if (initialDisplay) {
        attach(initialDisplay);
    } else {
        manager.once("display-opened", (openedDisplay: Display): void => {
            attach(openedDisplay);
        });
    }

    return provider;
};

const sourceLocation = (css: string, line: number, column: number): string | undefined => {
    const origin = new Input(css).origin(line, column);

    return origin === false
        ? undefined
        : `${origin.file ?? origin.url}:${String(origin.line)}:${String(origin.column)}`;
};

const trackRules = (rules: string[], previous: LoadedRule[]): LoadedRule[] => {
    const warnings = new Map(previous.map((rule) => [rule.css, rule.warnings]));
    let nextLine = 0;

    return rules.map((css) => {
        const firstLine = nextLine;
        nextLine += css.split("\n").length;

        return { css, firstLine, warnings: warnings.get(css) ?? new Set() };
    });
};

const attachParsingErrorLogger = (provider: CssProvider, log: Logger, subject: string): RuleLoader => {
    let loaded: LoadedRule[] = [];

    provider.on("parsing-error", (section, error) => {
        const { lines, lineChars } = section.getStartLocation();
        const rule = loaded.findLast(({ firstLine }) => firstLine <= lines);

        if (rule === undefined) {
            return;
        }

        const line = lines - rule.firstLine + 1;
        const column = lineChars + 1;
        const warning = `${String(line)}:${String(column)}: ${error.message}`;

        if (rule.warnings.has(warning)) {
            return;
        }

        rule.warnings.add(warning);
        const location = sourceLocation(rule.css, line, column) ?? section.toString();
        log.warn(`GTK4 rejected ${subject} at ${location}: ${error.message}`);
    });

    return (rules) => {
        loaded = trackRules(rules, loaded);
    };
};

/**
 * Registers a provider and returns the function that loads `rules` into it in place of those it holds. Outside
 * production, what GTK rejects in a rule is logged once, until a load leaves that rule out, and names the file and line
 * that the rule's inline source map gives.
 */
const createRuleLoader = (log: Logger, subject: string, options?: Partial<ProviderOptions>): RuleLoader => {
    const provider = registerProviderForDefaultDisplay(options);
    const track = process.env.NODE_ENV === "production" ? undefined : attachParsingErrorLogger(provider, log, subject);

    return (rules) => {
        track?.(rules);
        provider.loadFromString(rules.join("\n"));
    };
};

export { createRuleLoader, type RuleLoader };

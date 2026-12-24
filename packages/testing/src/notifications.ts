import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { TEST_NOTIFICATIONS_SERVICE } from "@gtkx/utils";
import type { WaitForOptions } from "./types.js";
import { runInAct } from "./act.js";
import { formatTextMatcher } from "./errors.js";
import { isTextMatch } from "./matchers.js";
import { usageError } from "./usage-error.js";
import { waitFor } from "./wait-for.js";

/**
 * A desktop notification the app sent, as the notifications service of the test's headless display shows it. Its
 * fields are a copy taken when a query found it.
 */
type DesktopNotification = {
    /** The title the app gave the notification. */
    title: string;
    /** The notification's body, or an empty string when it has none. */
    body: string;
    /** The labels of the notification's buttons, in the order the app added them. */
    buttons: string[];
    /**
     * Clicks the notification, as a user would, and closes it. Without a label, this runs the notification's default
     * action, or activates the application when it has none; with a button's label, it runs that button's action.
     * Resolves once the action has run and React has applied its updates.
     *
     * @param button The label of the button to click.
     * @throws When the notification has no button with that label, or is no longer shown.
     */
    activate: (button?: string) => Promise<void>;
    /**
     * Closes the notification without running an action, as a user dismissing it would.
     *
     * @throws When the notification is no longer shown.
     */
    dismiss: () => Promise<void>;
};

/** Options for {@link queryNotification}: which notification to look for. */
type QueryNotificationOptions = {
    /** The notification's title: equal to a string, or matching a regular expression. */
    title?: string | RegExp | undefined;
};

/** Options for {@link findNotification}: which notification to find, and how long to wait for it. */
type FindNotificationOptions = WaitForOptions & QueryNotificationOptions;

type ShownNotification = { id: number; title: string; body: string; actions: string[] };
type Button = { key: string; label: string };

const DEFAULT_ACTION = "default";

const callService = async (method: string, parameters: GLib.Variant | null) => {
    const connection = await Gio.busGet(Gio.BusType.SESSION);

    return connection.call(
        TEST_NOTIFICATIONS_SERVICE.name,
        TEST_NOTIFICATIONS_SERVICE.path,
        TEST_NOTIFICATIONS_SERVICE.interface,
        method,
        parameters,
        null,
        Gio.DBusCallFlags.NONE,
        -1,
    );
};

const readNotifications = async (): Promise<ShownNotification[]> => {
    const [shown] = (await callService("GetNotifications", null)).deepUnpack<"(a(ussas))">();

    return shown.map(([id, title, body, actions]) => ({ id, title, body, actions }));
};

const readButtons = (actions: string[]): Button[] =>
    actions.flatMap((key, index) => {
        const label = actions[index + 1];

        return index % 2 === 0 && key !== DEFAULT_ACTION && label !== undefined ? [{ key, label }] : [];
    });

const toDesktopNotification = ({ id, title, body, actions }: ShownNotification): DesktopNotification => {
    const buttons = readButtons(actions);

    return {
        title,
        body,
        buttons: buttons.map(({ label }) => label),
        activate: async (button) => {
            const key = button === undefined ? DEFAULT_ACTION : buttons.find(({ label }) => label === button)?.key;

            if (key === undefined) {
                throw usageError(new Error(`The notification '${title}' has no button '${String(button)}'`));
            }

            await runInAct(() => callService("InvokeAction", new GLib.Variant("(us)", [id, key])));
        },
        dismiss: async () => {
            await callService("Dismiss", new GLib.Variant("(u)", [id]));
        },
    };
};

const isTitleMatch = (notification: ShownNotification, title: string | RegExp | undefined): boolean =>
    title === undefined || isTextMatch(notification.title, title, "exact");

const describeQuery = (title: string | RegExp | undefined): string =>
    title === undefined ? "a notification" : `a notification titled ${formatTextMatcher(title)}`;

const describeShown = (shown: ShownNotification[]): string =>
    shown.length === 0 ? "No notification is shown." : `Shown: ${shown.map(({ title }) => `'${title}'`).join(", ")}.`;

const findMatch = (shown: ShownNotification[], title: string | RegExp | undefined): DesktopNotification | null => {
    const [match, ...others] = shown.filter((notification) => isTitleMatch(notification, title));

    if (others.length > 0) {
        throw new Error(`Found ${String(others.length + 1)} notifications matching ${describeQuery(title)}.`);
    }

    return match === undefined ? null : toDesktopNotification(match);
};

/**
 * Reads the notifications that the test's headless display shows now, without waiting, and returns the one matching
 * the options. Use it to assert that the app withdrew a notification or never sent it. It takes into account all that
 * the app has sent and withdrawn so far; wrap the assertion in `waitFor` when the app does so later.
 *
 * @param options The title to match.
 * @returns The matching notification, or `null` when none matches.
 * @throws When more than one notification matches.
 */
const queryNotification = async ({ title }: QueryNotificationOptions = {}): Promise<DesktopNotification | null> =>
    findMatch(await readNotifications(), title);

/**
 * Waits until the notifications service of the test's headless display shows exactly one notification matching the
 * options, and returns it. The service receives what the app sends through `Gio.Application.sendNotification`.
 * Notifications close after each test that rendered, and every test file starts with none. To assert that no
 * notification is shown, use {@link queryNotification}.
 *
 * @param options The title to match, and how long to wait.
 * @returns The matching notification.
 * @throws When no notification, or more than one, matches before the timeout.
 */
const findNotification = (options: FindNotificationOptions = {}): Promise<DesktopNotification> => {
    const { title, ...waitForOptions } = options;

    return waitFor(
        async () => {
            const shown = await readNotifications();
            const match = findMatch(shown, title);

            if (match === null) {
                throw new Error(`Unable to find ${describeQuery(title)}. ${describeShown(shown)}`);
            }

            return match;
        },
        { stackTraceError: new Error("STACK_TRACE_MESSAGE"), ...waitForOptions },
    );
};

const dismissNotifications = async (): Promise<void> => {
    await callService("DismissAll", null);
};

export {
    dismissNotifications,
    findNotification,
    queryNotification,
    type DesktopNotification,
    type FindNotificationOptions,
    type QueryNotificationOptions,
};

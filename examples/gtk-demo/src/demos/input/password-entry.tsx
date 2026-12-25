import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkHeaderBar, GtkPasswordEntry } from "@gtkx/jsx/gtk";
import { createContext, type RefObject, useContext, useRef, useState } from "react";
import type { Demo, DemoProps, DemoProviderProps } from "../types.js";
import { useDemo } from "../../context/demo-context.js";
import sourceCode from "./password-entry.tsx?raw";

type PasswordEntryContextValue = {
    arePasswordsMatching: boolean;
    passwordRef: RefObject<Gtk.PasswordEntry | null>;
    confirmRef: RefObject<Gtk.PasswordEntry | null>;
    comparePasswords: () => void;
};

const PasswordEntryContext = createContext<PasswordEntryContextValue | null>(null);

const passwordEntryDemo: Demo = {
    id: "password-entry",
    title: "Entry/Password Entry",
    description:
        "GtkPasswordEntry provides common functionality of entries that are used to enter passwords " +
        "and other secrets.\n\nIt will display a warning if CapsLock is on, and it can optionally " +
        "provide a way to see the text.",
    keywords: [],
    component: PasswordEntryDemo,
    titlebar: PasswordEntryTitlebar,
    provider: PasswordEntryProvider,
    sourceCode,
    windowTitle: "Choose a Password",
    isResizable: false,
    isDeletable: false,
};

function usePasswordEntryContext(): PasswordEntryContextValue {
    const ctx = useContext(PasswordEntryContext);

    if (!ctx) {
        throw new Error("PasswordEntryContext is missing");
    }

    return ctx;
}

function PasswordEntryProvider({ children }: DemoProviderProps) {
    const [arePasswordsMatching, setArePasswordsMatching] = useState(false);
    const passwordRef = useRef<Gtk.PasswordEntry>(null);
    const confirmRef = useRef<Gtk.PasswordEntry>(null);

    const comparePasswords = () => {
        const password = passwordRef.current?.getText() ?? "";
        setArePasswordsMatching(password.length > 0 && password === confirmRef.current?.getText());
    };

    const value = {
        arePasswordsMatching,
        passwordRef,
        confirmRef,
        comparePasswords,
    };

    return <PasswordEntryContext.Provider value={value}>{children}</PasswordEntryContext.Provider>;
}

function PasswordEntryTitlebar({ onClose }: DemoProps) {
    const { arePasswordsMatching } = usePasswordEntryContext();
    const { setDefaultWidget } = useDemo();

    return (
        <GtkHeaderBar
            name="password-entry-header"
            showTitleButtons={false}
            end={
                <GtkButton
                    ref={setDefaultWidget}
                    label="_Done"
                    useUnderline
                    cssClasses={["suggested-action"]}
                    sensitive={arePasswordsMatching}
                    onClicked={onClose}
                />
            }
        />
    );
}

function PasswordEntryDemo() {
    const { passwordRef, confirmRef, comparePasswords } = usePasswordEntryContext();

    return (
        <GtkBox
            orientation={Gtk.Orientation.VERTICAL}
            spacing={6}
            marginStart={18}
            marginEnd={18}
            marginTop={18}
            marginBottom={18}
        >
            <GtkPasswordEntry
                ref={passwordRef}
                name="password-entry"
                showPeekIcon
                placeholderText="Password"
                accessibleLabel="Password"
                activatesDefault
                onChanged={comparePasswords}
            />
            <GtkPasswordEntry
                ref={confirmRef}
                name="confirm-entry"
                showPeekIcon
                placeholderText="Confirm"
                accessibleLabel="Confirm"
                activatesDefault
                onChanged={comparePasswords}
            />
        </GtkBox>
    );
}

export { passwordEntryDemo };

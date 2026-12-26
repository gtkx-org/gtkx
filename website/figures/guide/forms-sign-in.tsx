import { EntryRow, PasswordEntryRow, useForm } from "@gtkx/forms";
import { AdwPreferencesGroup } from "@gtkx/jsx/adw";

type Credentials = { username: string; password: string };

export const SignInForm = ({
    onSignIn,
}: {
    onSignIn: (credentials: Credentials) => void;
}) => {
    const form = useForm<Credentials>({
        defaultValues: { username: "", password: "" },
    });
    const submit = () => {
        void form.handleSubmit(onSignIn)();
    };

    return (
        <AdwPreferencesGroup>
            <EntryRow
                control={form.control}
                name="username"
                title="Username"
                rules={{ required: "Enter your username" }}
                onEntryActivated={submit}
            />
            <PasswordEntryRow
                control={form.control}
                name="password"
                title="Password"
                rules={{ required: "Enter your password" }}
                onEntryActivated={submit}
            />
        </AdwPreferencesGroup>
    );
};

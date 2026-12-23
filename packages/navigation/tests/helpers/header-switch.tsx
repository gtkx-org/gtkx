import type { ReactNode } from "react";
import { GtkButton } from "@gtkx/jsx/gtk";
import { useNavigation } from "@gtkx/navigation";
import { useEffect, useState } from "react";

/** A button that hides and shows the header of the screen it is in, and reports each time that screen mounts. */
const HeaderSwitch = ({ onMount }: { onMount: () => void }): ReactNode => {
    const navigation = useNavigation();
    const [isShown, setIsShown] = useState(true);

    useEffect(() => {
        onMount();
    }, [onMount]);

    return (
        <GtkButton
            label={isShown ? "Hide header" : "Show header"}
            onClicked={() => {
                setIsShown(!isShown);
                navigation.setOptions({ headerShown: !isShown });
            }}
        />
    );
};

export { HeaderSwitch };

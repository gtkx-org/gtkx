import { css } from "@gtkx/css";
import { GtkAdjustment, GtkScale } from "@gtkx/jsx/gtk";

const volume = css`
    &:hover slider {
        background: var(--accent-bg-color);
    }
`;

export const VolumeSlider = () => (
    <GtkScale
        accessibleLabel="Volume"
        cssClasses={[volume]}
        marginStart={12}
        marginEnd={12}
        adjustment={
            <GtkAdjustment
                upper={100}
                stepIncrement={1}
                pageIncrement={10}
                defaultValue={40}
            />
        }
    />
);

import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwClamp,
    AdwComboRow,
    AdwEnumListModel,
    AdwHeaderBar,
    AdwPreferencesGroup,
    AdwSpinRow,
    AdwStatusPage,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkAdjustment } from "@gtkx/jsx/gtk";
import { getClassType } from "@gtkx/runtime";
import { useState } from "react";

type WidthRowProps = { title: string; value: number; defaultValue: number; onChange: (value: number) => void };

const DEFAULT_MAXIMUM_SIZE = 400;
const DEFAULT_THRESHOLD = 300;
const UNITS = [Adw.LengthUnit.PX, Adw.LengthUnit.PT, Adw.LengthUnit.SP];

const WidthRow = ({ title, value, defaultValue, onChange }: WidthRowProps) => (
    <AdwSpinRow
        title={title}
        value={value}
        onNotifyValue={(next) => onChange(next ?? 0)}
        adjustment={
            <GtkAdjustment lower={0} upper={10000} value={defaultValue} pageIncrement={100} stepIncrement={10} />
        }
    />
);

const ClampPage = () => {
    const [maximumSize, setMaximumSize] = useState(DEFAULT_MAXIMUM_SIZE);
    const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
    const [unit, setUnit] = useState(Adw.LengthUnit.SP);
    const [expression] = useState(() => Gtk.PropertyExpression.new(getClassType(Adw.EnumListItem), null, "nick"));

    return (
        <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
            <AdwStatusPage
                iconName="widget-clamp-symbolic"
                title="Clamp"
                description="This page is clamped to smoothly grow up to a maximum width"
            >
                <AdwClamp maximumSize={maximumSize} tighteningThreshold={threshold} unit={unit}>
                    <AdwPreferencesGroup>
                        <WidthRow
                            title="Maximum Width"
                            value={maximumSize}
                            defaultValue={DEFAULT_MAXIMUM_SIZE}
                            onChange={setMaximumSize}
                        />
                        <WidthRow
                            title="Tightening Threshold"
                            value={threshold}
                            defaultValue={DEFAULT_THRESHOLD}
                            onChange={setThreshold}
                        />
                        <AdwComboRow
                            title="Unit"
                            selected={unit}
                            expression={expression}
                            model={<AdwEnumListModel enumType={Adw.LengthUnit.__type__} />}
                            onNotifySelected={(value) => {
                                const next = UNITS[value];

                                if (next !== undefined) {
                                    setUnit(next);
                                }
                            }}
                        />
                    </AdwPreferencesGroup>
                </AdwClamp>
            </AdwStatusPage>
        </AdwToolbarView>
    );
};

export { ClampPage };

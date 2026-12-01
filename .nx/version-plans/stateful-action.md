---
__default__: minor
---

`@gtkx/components` adds `StatefulAction`, an action whose state is a plain value: `<StatefulAction name="preview" state={preview} onStateChange={setPreview} />`. Boolean and string states infer their GVariant type, and `stateType` names it for any other state. `GSimpleAction` keeps taking and reporting `GLib.Variant` values.

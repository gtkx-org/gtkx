---
title: "Upgrading to 3.0"
description: "Prepare a GTKX 2.x application for GTKX 3.0 by moving off the APIs it will remove."
---

# Upgrading to 3.0

GTKX 3.0 will remove the APIs that 2.x releases deprecate. Each has a replacement that works on 2.x, so you can move to it before you upgrade. [Releases](/releases) gives the schedule.

## Prepare on 2.x

Your editor strikes through a deprecated name and shows its replacement, and `tsc` accepts the name until 3.0.

### Renamed symbols

| Deprecated name    | Use instead                                                                            | Package       | Deprecated in |
| ------------------ | -------------------------------------------------------------------------------------- | ------------- | ------------- |
| `SettingsSchemaOf` | [`TypedSettingsSchema`](/reference/@gtkx/react/index/type-aliases/TypedSettingsSchema) | `@gtkx/react` | 2.5.0         |
| `indentOf`         | `getIndent`                                                                            | `@gtkx/utils` | 2.5.0         |

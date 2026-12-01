---
__default__: minor
---

Configure objects a parent creates itself, such as an application's style manager or a source view's completion, by passing an element to the read-only property that holds them: `<AdwApplication styleManager={<AdwStyleManager colorScheme={scheme} />}>`. GTKX applies the element's props and handlers to the parent's instance instead of constructing a new one, and disconnects the handlers when the element is removed.

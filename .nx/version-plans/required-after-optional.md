---
__default__: patch
---

A generated function no longer types a required argument as optional because an optional one comes before it. GIR marks some arguments optional, such as the `display` of `GstVulkan.vulkanHandleSetContext`, and every argument after one was typed as optional too, though leaving out a required one, such as its `instance`, threw a `TypeError`. The optional argument is now typed `T | null | undefined`, and the arguments after it are required, as in GJS. This changes six declarations: `GLib.prefixErrorLiteral` requires `prefix`, `Gst.BufferListFunc` passes `idx` as a `number`, `GstVulkan.VulkanHandle.setContext`, `GstVulkan.vulkanHandleSetContext` and `GstVulkan.vulkanEnsureElementData` require their instance, and `GstVulkan.vulkanEnsureElementDevice` requires `deviceId`. Passing a value that may be `undefined` for one of these now-required arguments no longer compiles. The generated JavaScript is unchanged.

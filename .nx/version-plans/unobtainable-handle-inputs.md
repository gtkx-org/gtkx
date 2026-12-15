---
__default__: patch
---

`GstCuda.CudaContext.newWrapped()`, `CudaContext.pop()` and `CudaAllocator.allocWrapped()` are no longer bound, because no binding hands out the CUDA context or device pointer they require, so every call to them threw.

/* Preloaded to hide the host's libuv from dlsym, as on runtimes such as Deno that have none. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <string.h>

void *dlsym(void *handle, const char *symbol) {
    void *(*next)(void *, const char *) = (void *(*)(void *, const char *))dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.34");
    return next(handle, strncmp(symbol, "uv_", 3) == 0 ? "gtkx_hidden_libuv_symbol" : symbol);
}

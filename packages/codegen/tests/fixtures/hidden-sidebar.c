#define _GNU_SOURCE
#include <dlfcn.h>
#include <string.h>

void *dlsym(void *library, const char *symbol)
{
    void *(*find)(void *, const char *) = dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.34");

    return find(library, strncmp(symbol, "adw_sidebar_", strlen("adw_sidebar_")) == 0 ? "adw_missing" : symbol);
}

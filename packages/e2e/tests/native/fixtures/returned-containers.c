#include <gio/gio.h>
#include <sanitizer/asan_interface.h>

static const char **recorded;

/* Asks `info` for its supported types and remembers the array it returned. */
void gtkx_returned_record(GAppInfo *info)
{
    recorded = g_app_info_get_supported_types(info);
}

/* Whether a new call on `info` returns the array the remembered call returned. */
gboolean gtkx_returned_is_current(GAppInfo *info)
{
    return (gconstpointer)g_app_info_get_supported_types(info) == (gconstpointer)recorded;
}

/* Joins the strings of the remembered array with ',', which reads every one of them. */
gchar *gtkx_returned_read(void)
{
    return g_strjoinv(",", (gchar **)recorded);
}

/* Whether the remembered array has been freed. */
gboolean gtkx_returned_is_freed(void)
{
    return __asan_address_is_poisoned(recorded);
}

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

/* Sums the numbers of the array `produce` transfers, which it counts in its argument. */
gdouble gtkx_returned_sum_owned(gdouble *(*produce)(gint *length))
{
    gint length = 0;
    g_autofree gdouble *values = produce(&length);
    gdouble sum = 0;

    for (gint index = 0; index < length; index++)
        sum += values[index];
    return sum;
}

/* Whether `produce` transferred a record, which this frees. */
gboolean gtkx_returned_take_owned(gpointer (*produce)(void))
{
    g_autofree gpointer record = produce();

    return record != NULL;
}

/* Whether `produce` returned a record, which it keeps. */
gboolean gtkx_returned_has_borrowed(gpointer (*produce)(void))
{
    return produce() != NULL;
}

/* Reads the strings and counts the entries that `produce` writes to its arguments and keeps. */
gchar *gtkx_returned_read_outputs(void (*produce)(const gchar ***names, GHashTable **table))
{
    const gchar **names = NULL;
    GHashTable *table = NULL;

    produce(&names, &table);
    g_autofree gchar *joined = g_strjoinv(",", (gchar **)names);

    return g_strdup_printf("%s %u", joined, g_hash_table_size(table));
}

/* Whether `produce` writes the same string when it is called again. */
gboolean gtkx_returned_keeps_string(void (*produce)(const gchar **text))
{
    const gchar *first = NULL, *second = NULL;

    produce(&first);
    produce(&second);
    return first != NULL && first == second;
}

/* How many references to the first specification `produce` writes are dropped when it writes another one. */
guint gtkx_returned_count_dropped(void (*produce)(GParamSpec **spec))
{
    GParamSpec *first = NULL, *second = NULL;

    produce(&first);
    guint references = first->ref_count;
    g_param_spec_ref(first);
    produce(&second);
    guint dropped = references + 1 - first->ref_count;
    g_param_spec_unref(first);

    return dropped;
}

/* Lends `use` a record for the duration of the call. */
void gtkx_returned_lend(void (*use)(gint64 *record))
{
    gint64 record[2] = {1, 2};

    use(record);
}

/* Counts the entries of the table `produce` transfers. */
guint gtkx_returned_count_owned(GHashTable *(*produce)(void))
{
    g_autoptr(GHashTable) table = produce();

    return table == NULL ? 0 : g_hash_table_size(table);
}

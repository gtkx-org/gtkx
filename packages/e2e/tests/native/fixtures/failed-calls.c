#include <glib.h>

typedef gint (*GtkxFailedCallback)(gchar *text, gpointer user_data);

static GtkxFailedCallback kept_callback;
static gpointer kept_data;

static gboolean fail(GError **error)
{
    g_set_error_literal(error, G_FILE_ERROR, G_FILE_ERROR_FAILED, "failed");
    return FALSE;
}

gboolean gtkx_failed_call_drop(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    (void)callback;
    (void)user_data;
    return fail(error);
}

gboolean gtkx_failed_call_run(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    callback(g_strdup("ran"), user_data);
    return fail(error);
}

gboolean gtkx_failed_call_keep(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    kept_callback = callback;
    kept_data = user_data;
    return fail(error);
}

gint gtkx_failed_call_run_kept(void)
{
    GtkxFailedCallback callback = kept_callback;
    kept_callback = NULL;
    return callback(g_strdup("late"), kept_data);
}

#include <glib.h>

typedef gchar *(*GtkxTextRelayFunc)(const gchar *text, gpointer user_data);

/* Calls `func` with `inner`, then joins `outer`, `inner` and what `func` returned with '|', so the
 * result shows whether an argument changed while `func` ran. */
gchar *gtkx_text_relay(const gchar *outer, const gchar *inner, GtkxTextRelayFunc func, gpointer user_data)
{
    gchar *returned = func(inner, user_data);
    gchar *joined = g_strjoin("|", outer, inner, returned, NULL);

    g_free(returned);
    return joined;
}

/* Appends `text` to the string `inout` holds, which the caller owns before and after. */
void gtkx_text_append(const gchar *text, gchar **inout)
{
    gchar *appended = g_strconcat(*inout, text, NULL);

    g_free(*inout);
    *inout = appended;
}

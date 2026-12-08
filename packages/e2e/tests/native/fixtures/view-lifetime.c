#include <glib.h>
#include <string.h>

typedef void (*GtkxViewHook)(void);
typedef const guint8 *(*GtkxViewProduce)(void);

static guint gtkx_view_sum(const guint8 *data, gsize length)
{
    guint sum = 0;
    for (gsize index = 0; index < length; index++) {
        sum += data[index];
    }
    return sum;
}

guint gtkx_view_sum_after_hook(const guint8 *data, gsize length, GtkxViewHook hook)
{
    hook();
    return gtkx_view_sum(data, length);
}

guint gtkx_view_sum_with_items(const guint8 *data, gsize length, const guint8 *items)
{
    (void)items;
    return gtkx_view_sum(data, length);
}

guint gtkx_view_sum_after_log(const guint8 *data, gsize length)
{
    g_log("GtkxView", G_LOG_LEVEL_MESSAGE, "reading %" G_GSIZE_FORMAT " bytes", length);
    return gtkx_view_sum(data, length);
}

void gtkx_view_fill_after_hook(guint8 *data, gsize length, guint8 value, GtkxViewHook hook)
{
    hook();
    memset(data, value, length);
}

guint gtkx_view_sum_returned(GtkxViewProduce produce, gsize length, GtkxViewHook after)
{
    const guint8 *data = produce();
    after();
    return data == NULL ? G_MAXUINT : gtkx_view_sum(data, length);
}

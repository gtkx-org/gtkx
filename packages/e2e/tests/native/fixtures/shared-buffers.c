#include <gio/gio.h>
#include <string.h>

typedef struct {
    const guint8 *data;
    gsize length;
} GtkxSumJob;

static GMutex gate_lock;
static GCond gate_opened;
static gboolean gate_open;

void gtkx_shared_fill(gpointer data, gsize length, guint8 value)
{
    memset(data, value, length);
}

static guint gtkx_shared_sum(const guint8 *data, gsize length)
{
    guint sum = 0;
    for (gsize index = 0; index < length; index++) {
        sum += data[index];
    }
    return sum;
}

static void gtkx_shared_sum_in_thread(GTask *task, gpointer source, gpointer task_data,
                                      GCancellable *cancellable)
{
    (void)source;
    (void)cancellable;
    GtkxSumJob *job = task_data;
    g_mutex_lock(&gate_lock);
    while (!gate_open) {
        g_cond_wait(&gate_opened, &gate_lock);
    }
    gate_open = FALSE;
    g_mutex_unlock(&gate_lock);
    g_task_return_int(task, gtkx_shared_sum(job->data, job->length));
}

void gtkx_shared_sum_async(const guint8 *data, gsize length, GCancellable *cancellable,
                           GAsyncReadyCallback callback, gpointer user_data)
{
    GTask *task = g_task_new(NULL, cancellable, callback, user_data);
    GtkxSumJob *job = g_new(GtkxSumJob, 1);
    job->data = data;
    job->length = length;
    g_task_set_task_data(task, job, g_free);
    g_task_run_in_thread(task, gtkx_shared_sum_in_thread);
    g_object_unref(task);
}

guint gtkx_shared_sum_finish(GAsyncResult *result)
{
    return (guint)g_task_propagate_int(G_TASK(result), NULL);
}

void gtkx_shared_open_gate(void)
{
    g_mutex_lock(&gate_lock);
    gate_open = TRUE;
    g_cond_signal(&gate_opened);
    g_mutex_unlock(&gate_lock);
}

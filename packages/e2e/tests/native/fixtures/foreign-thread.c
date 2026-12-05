#include <glib-object.h>

typedef gint (*GtkxForeignCallback)(gint value, gint *doubled, gpointer user_data);
typedef gboolean (*GtkxForeignFallible)(gint value, gpointer user_data, GError **error);

typedef struct {
    GObject parent_instance;
} GtkxForeignEmitter;

typedef struct {
    GObjectClass parent_class;
} GtkxForeignEmitterClass;

typedef struct {
    GThread *thread;
    GtkxForeignCallback callback;
    GtkxForeignFallible fallible;
    gpointer user_data;
    GDestroyNotify destroy;
    GObject *emitter;
    gint value;
    gint result;
    gint doubled;
    GError *error;
    gint done;
} GtkxForeignJob;

static GThread *main_thread;
static guint request_signal;

G_DEFINE_TYPE(GtkxForeignEmitter, gtkx_foreign_emitter, G_TYPE_OBJECT)

static void gtkx_foreign_emitter_class_init(GtkxForeignEmitterClass *klass)
{
    request_signal = g_signal_new("request", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL,
                                  NULL, NULL, G_TYPE_INT, 1, G_TYPE_INT);
}

static void gtkx_foreign_emitter_init(GtkxForeignEmitter *self)
{
    (void)self;
}

GtkxForeignEmitter *gtkx_foreign_emitter_new(void)
{
    return g_object_new(gtkx_foreign_emitter_get_type(), NULL);
}

gboolean gtkx_foreign_thread_is_main(void)
{
    return g_thread_self() == main_thread;
}

static gpointer run_job(gpointer data)
{
    GtkxForeignJob *job = data;

    if (job->emitter != NULL) {
        g_signal_emit(job->emitter, request_signal, 0, job->value, &job->result);
    } else if (job->fallible != NULL) {
        job->result = job->fallible(job->value, job->user_data, &job->error);
    } else {
        job->result = job->callback(job->value, &job->doubled, job->user_data);
    }
    g_atomic_int_set(&job->done, 1);
    return NULL;
}

static GtkxForeignJob *start_job(GtkxForeignJob *job)
{
    main_thread = g_thread_self();
    job->doubled = -1;
    job->thread = g_thread_new("gtkx-foreign-job", run_job, job);
    return job;
}

GtkxForeignJob *gtkx_foreign_job_call(gint value, GtkxForeignCallback callback, gpointer user_data,
                                      GDestroyNotify destroy)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->callback = callback;
    job->user_data = user_data;
    job->destroy = destroy;
    return start_job(job);
}

GtkxForeignJob *gtkx_foreign_job_try(gint value, GtkxForeignFallible fallible, gpointer user_data,
                                     GDestroyNotify destroy)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->fallible = fallible;
    job->user_data = user_data;
    job->destroy = destroy;
    return start_job(job);
}

GtkxForeignJob *gtkx_foreign_job_emit(GtkxForeignEmitter *emitter, gint value)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->emitter = g_object_ref(G_OBJECT(emitter));
    return start_job(job);
}

gboolean gtkx_foreign_job_is_done(GtkxForeignJob *job)
{
    return g_atomic_int_get(&job->done) != 0;
}

gint gtkx_foreign_job_result(GtkxForeignJob *job)
{
    return job->result;
}

gint gtkx_foreign_job_doubled(GtkxForeignJob *job)
{
    return job->doubled;
}

gboolean gtkx_foreign_job_failed(GtkxForeignJob *job)
{
    return job->error != NULL;
}

void gtkx_foreign_job_free(GtkxForeignJob *job)
{
    g_thread_join(job->thread);
    if (job->emitter != NULL) {
        g_object_unref(job->emitter);
    }
    if (job->destroy != NULL) {
        job->destroy(job->user_data);
    }
    g_clear_error(&job->error);
    g_free(job);
}

/* Calls the callback on a new thread and joins it, so the calling thread blocks on the thread
 * that calls back. */
gint gtkx_foreign_call_joined(gint value, GtkxForeignCallback callback, gpointer user_data,
                              gint *doubled)
{
    GtkxForeignJob job = { .value = value, .callback = callback, .user_data = user_data };
    start_job(&job);
    g_thread_join(job.thread);
    *doubled = job.doubled;
    return job.result;
}

void gtkx_foreign_sleep(guint milliseconds)
{
    g_usleep((gulong)milliseconds * 1000);
}

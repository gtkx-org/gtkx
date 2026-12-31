#define G_LOG_DOMAIN "GtkxFibers"
#define G_LOG_USE_STRUCTURED 1

#include <gio/gio.h>
#include <ucontext.h>

#define STACK_SIZE (1024 * 1024)

typedef gint (*GtkxFiberCallback)(gint value, gpointer user_data);

typedef struct {
    ucontext_t caller;
    ucontext_t fiber;
    GtkxFiberCallback callback;
    gpointer user_data;
    GAction *action;
    GOutputStream *stream;
    const gchar *message;
    gint result;
} GtkxFiberWork;

static GtkxFiberWork *current;

static void work_on_fiber(void)
{
    if (current->callback != NULL) {
        current->result = current->callback(1, current->user_data);
    } else if (current->action != NULL) {
        g_action_activate(current->action, NULL);
    } else if (current->stream != NULL) {
        GError *error = NULL;
        gboolean is_closed = g_output_stream_close(current->stream, NULL, &error);

        current->result = !is_closed && error != NULL;
        g_clear_error(&error);
    } else {
        g_message("%s", current->message);
    }
}

/* Runs the work on a stack of its own, as a library that schedules fibers does. */
static gint run_on_fiber(GtkxFiberWork *work)
{
    gpointer stack = g_malloc(STACK_SIZE);

    getcontext(&work->fiber);
    work->fiber.uc_stack.ss_sp = stack;
    work->fiber.uc_stack.ss_size = STACK_SIZE;
    work->fiber.uc_link = &work->caller;
    makecontext(&work->fiber, work_on_fiber, 0);
    current = work;
    swapcontext(&work->caller, &work->fiber);
    current = NULL;
    g_free(stack);
    return work->result;
}

gint gtkx_fiber_call(GtkxFiberCallback callback, gpointer user_data)
{
    GtkxFiberWork work = { .callback = callback, .user_data = user_data };

    return run_on_fiber(&work);
}

void gtkx_fiber_activate(GAction *action)
{
    GtkxFiberWork work = { .action = action };

    run_on_fiber(&work);
}

/* Reports whether closing the stream failed with an error. */
gboolean gtkx_fiber_close(GOutputStream *stream)
{
    GtkxFiberWork work = { .stream = stream };

    return run_on_fiber(&work);
}

void gtkx_fiber_log(const gchar *message)
{
    GtkxFiberWork work = { .message = message };

    run_on_fiber(&work);
}

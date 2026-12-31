#include <gdk/wayland/gdkwayland.h>
#include <pthread.h>

/* Reads without waiting for data, so that it nearly always takes an event before a thread that the event wakes. */
static void *read_connection(void *connection) {
    struct wl_event_queue *queue = wl_display_create_queue(connection);

    while (wl_display_prepare_read_queue(connection, queue) == 0 && wl_display_read_events(connection) == 0) {
    }

    return NULL;
}

void gtkx_read_display(void) {
    pthread_t thread;
    pthread_create(&thread, NULL, read_connection, gdk_wayland_display_get_wl_display(gdk_display_get_default()));
    pthread_detach(thread);
}

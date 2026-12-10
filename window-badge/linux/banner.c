// Coral CLAUDE banner at the top centre of Claude desktop windows (Linux, X11/XWayland).
// The app is not changed: this is a separate small click-through window that the
// window manager keeps above its Claude window (WM_TRANSIENT_FOR). An earlier
// version drew a child window inside Claude's own window; Claude's GPU frames
// painted over it, which made it blink.
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/Xatom.h>
#include <X11/extensions/shape.h>
#include <cairo/cairo-xlib.h>
#include <math.h>
#include <poll.h>
#include <strings.h>

#define HEIGHT 24
#define TOP 10

typedef struct { Window parent, window; int width, x, y, mapped; } Banner;

static int ignore_error(Display *d, XErrorEvent *e) {
    (void)d; (void)e;
    return 0; // A window may close between listing and drawing.
}

// Eight-ray spark, drawn as lines so it does not depend on font coverage.
static void spark(cairo_t *c, double x, double y, double r) {
    cairo_set_line_width(c, 1.8);
    cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
    for (int i = 0; i < 4; i++) {
        double a = i * M_PI / 4;
        cairo_move_to(c, x - r * cos(a), y - r * sin(a));
        cairo_line_to(c, x + r * cos(a), y + r * sin(a));
    }
    cairo_stroke(c);
}

static Visual *visual;   // 32-bit visual, so the inside of the box can be see-through
static Colormap colormap;

static void paint(Display *d, Banner *b) {
    cairo_surface_t *surface = cairo_xlib_surface_create(d, b->window, visual, b->width, HEIGHT);
    cairo_t *c = cairo_create(surface);
    cairo_set_operator(c, CAIRO_OPERATOR_SOURCE);
    cairo_set_source_rgba(c, 0, 0, 0, 0); // fully transparent inside
    cairo_paint(c);
    cairo_set_operator(c, CAIRO_OPERATOR_OVER);
    cairo_set_source_rgb(c, 0.851, 0.467, 0.341); // Claude coral, #D97757: outline, text and sparks
    cairo_set_line_width(c, 1.5);
    cairo_rectangle(c, 0.75, 0.75, b->width - 1.5, HEIGHT - 1.5);
    cairo_stroke(c);
    cairo_select_font_face(c, "Sans", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
    cairo_set_font_size(c, 13);
    const char *label = "C L A U D E";
    cairo_text_extents_t ext;
    cairo_text_extents(c, label, &ext);
    cairo_move_to(c, (b->width - ext.width) / 2 - ext.x_bearing, HEIGHT / 2.0 - ext.height / 2 - ext.y_bearing);
    cairo_show_text(c, label);
    for (int side = -1; side <= 1; side += 2)
        spark(c, b->width / 2.0 + side * (ext.width / 2.0 + 14), HEIGHT / 2.0, 5.5);
    cairo_destroy(c);
    cairo_surface_destroy(surface);
}

static Window create(Display *d, Window parent, int x, int y, int width) {
    Window root = DefaultRootWindow(d);
    XSetWindowAttributes attrs = {.background_pixel = 0, .border_pixel = 0, .colormap = colormap, .event_mask = ExposureMask};
    Window w = XCreateWindow(d, root, x, y, width, HEIGHT, 0, 32, InputOutput, visual, CWBackPixel | CWBorderPixel | CWColormap | CWEventMask, &attrs);
    XStoreName(d, w, "Claude top banner");
    XClassHint cls = {.res_name = "claude-top-banner", .res_class = "claude-top-banner"};
    XSetClassHint(d, w, &cls);
    XSetTransientForHint(d, w, parent); // stays above its Claude window, hides with it
    XWMHints hints = {.flags = InputHint, .input = False}; // never takes keyboard focus
    XSetWMHints(d, w, &hints);
    XSizeHints size = {.flags = USPosition | PPosition | PMinSize | PMaxSize, .x = x, .y = y,
                       .min_width = width, .max_width = width, .min_height = HEIGHT, .max_height = HEIGHT};
    XSetWMNormalHints(d, w, &size);
    long motif[5] = {2, 0, 0, 0, 0}; // no title bar or border
    Atom motif_atom = XInternAtom(d, "_MOTIF_WM_HINTS", False);
    XChangeProperty(d, w, motif_atom, motif_atom, 32, PropModeReplace, (unsigned char *)motif, 5);
    Atom type = XInternAtom(d, "_NET_WM_WINDOW_TYPE_UTILITY", False);
    XChangeProperty(d, w, XInternAtom(d, "_NET_WM_WINDOW_TYPE", False), XA_ATOM, 32, PropModeReplace, (unsigned char *)&type, 1);
    Atom state[2] = {XInternAtom(d, "_NET_WM_STATE_SKIP_TASKBAR", False), XInternAtom(d, "_NET_WM_STATE_SKIP_PAGER", False)};
    XChangeProperty(d, w, XInternAtom(d, "_NET_WM_STATE", False), XA_ATOM, 32, PropModeReplace, (unsigned char *)state, 2);
    XShapeCombineRectangles(d, w, ShapeInput, 0, 0, NULL, 0, ShapeSet, Unsorted); // clicks pass through
    return w;
}

int main(void) {
    Display *d = XOpenDisplay(NULL);
    if (!d) return 1;
    int event, error;
    if (!XShapeQueryExtension(d, &event, &error)) return 1;
    XSetErrorHandler(ignore_error);
    Window root = DefaultRootWindow(d);
    XVisualInfo info;
    if (!XMatchVisualInfo(d, DefaultScreen(d), 32, TrueColor, &info)) return 1;
    visual = info.visual;
    colormap = XCreateColormap(d, root, visual, AllocNone);
    Atom list = XInternAtom(d, "_NET_CLIENT_LIST", False);
    Banner banners[64] = {0};
    for (;;) {
        Atom type; int format; unsigned long count, rest; unsigned char *data = NULL;
        if (XGetWindowProperty(d, root, list, 0, 65536, False, XA_WINDOW, &type, &format, &count, &rest, &data) == Success && type == XA_WINDOW) {
            Window *windows = (Window *)data;
            for (int i = 0; i < 64; i++) if (banners[i].parent) {
                unsigned long j = 0;
                while (j < count && windows[j] != banners[i].parent) j++;
                if (j == count) { XDestroyWindow(d, banners[i].window); banners[i] = (Banner){0}; }
            }
            for (unsigned long j = 0; j < count; j++) {
                Window parent = windows[j]; XClassHint cl = {0};
                if (!XGetClassHint(d, parent, &cl)) continue;
                int match = cl.res_class && !strcasecmp(cl.res_class, "com.anthropic.Claude");
                XFree(cl.res_class); XFree(cl.res_name);
                if (!match) continue;
                int i = 0;
                while (i < 64 && banners[i].parent != parent) i++;
                if (i == 64) { i = 0; while (i < 64 && banners[i].parent) i++; }
                if (i == 64) continue;
                Banner *b = &banners[i];
                XWindowAttributes a; int px, py; Window child;
                int visible = XGetWindowAttributes(d, parent, &a) && a.map_state == IsViewable &&
                    XTranslateCoordinates(d, parent, root, 0, 0, &px, &py, &child);
                int width = visible ? a.width / 3 : 0; if (width > 500) width = 500;
                // Hidden or small windows (pop-ups, quick entry) get no banner.
                if (!visible || width < 200 || a.height < 300) {
                    if (b->window && b->mapped) { XUnmapWindow(d, b->window); b->mapped = 0; }
                    continue;
                }
                int x = px + (a.width - width) / 2, y = py + TOP;
                if (b->window && b->width != width) { XDestroyWindow(d, b->window); b->window = 0; b->mapped = 0; }
                if (!b->window) {
                    b->parent = parent; b->width = width; b->x = x; b->y = y;
                    b->window = create(d, parent, x, y, width);
                }
                if (!b->mapped) { XMapWindow(d, b->window); XMoveWindow(d, b->window, x, y); b->mapped = 1; b->x = x; b->y = y; }
                else if (b->x != x || b->y != y) { XMoveWindow(d, b->window, x, y); b->x = x; b->y = y; }
            }
        }
        if (data) XFree(data);
        XFlush(d);
        // Follow window moves closely; repaint only when the server asks.
        struct pollfd fd = {.fd = ConnectionNumber(d), .events = POLLIN};
        poll(&fd, 1, 120);
        while (XPending(d)) {
            XEvent ev; XNextEvent(d, &ev);
            if (ev.type != Expose || ev.xexpose.count) continue;
            for (int i = 0; i < 64; i++)
                if (banners[i].window == ev.xexpose.window) paint(d, &banners[i]);
        }
    }
}

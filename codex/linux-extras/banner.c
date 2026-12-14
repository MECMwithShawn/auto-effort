// External click-through X11 child window for the stock Linux Desktop.
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/Xatom.h>
#include <X11/extensions/shape.h>
#include <cairo/cairo-xlib.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <stdlib.h>
#include <strings.h>
#include <unistd.h>

typedef struct { Window parent, window, badge, title; int width; } Banner;
static int disappearing_window(Display *d, XErrorEvent *e) {
    (void)d; (void)e;
    return 0; // A Desktop window may close between enumeration and drawing.
}

static void paint(Display *d, Banner *b, Visual *visual) {
    cairo_surface_t *surface = cairo_xlib_surface_create(d, b->window, visual, b->width, 30);
    cairo_t *c = cairo_create(surface);
    // A one-bit window shape leaves the composer visible through the interior.
    // Draw the exact same outline and glyph geometry into the shape mask.
    Pixmap mask=XCreatePixmap(d,b->window,b->width,30,1);
    cairo_surface_t *ms=cairo_xlib_surface_create_for_bitmap(d,mask,DefaultScreenOfDisplay(d),b->width,30);
    cairo_t *mc=cairo_create(ms);
    cairo_set_operator(mc,CAIRO_OPERATOR_CLEAR); cairo_paint(mc);
    cairo_set_operator(mc,CAIRO_OPERATOR_OVER); cairo_set_source_rgba(mc,1,1,1,1);
    cairo_set_source_rgb(c,.06,.62,.43);
    cairo_t *targets[]={c,mc};
    for(int k=0;k<2;k++){
        cairo_t *ctx=targets[k];
        cairo_set_line_width(ctx,1);
        cairo_rectangle(ctx,.5,.5,b->width-1,29); cairo_stroke(ctx);
    }
    for(int k=0;k<2;k++){
        cairo_t *ctx=targets[k];
        cairo_select_font_face(ctx,"Sans",CAIRO_FONT_SLANT_NORMAL,CAIRO_FONT_WEIGHT_BOLD);
        cairo_set_font_size(ctx,15);
        const char *label="C O D E X";
        cairo_text_extents_t ext;
        cairo_text_extents(ctx,label,&ext);
        cairo_move_to(ctx,(b->width-ext.width)/2-ext.x_bearing,15-ext.height/2-ext.y_bearing);
        cairo_text_path(ctx,label);
        cairo_set_line_join(ctx,CAIRO_LINE_JOIN_ROUND);
        cairo_set_line_width(ctx,1.8);
        if(k==0) cairo_set_source_rgb(ctx,.035,.075,.065);
        cairo_stroke_preserve(ctx);
        if(k==0) cairo_set_source_rgb(ctx,.30,.86,.63);
        cairo_fill(ctx);
        // Point-up hexagons drawn independently of symbol fonts.
        for(int side=-1;side<=1;side+=2){
            double x=b->width/2.0+side*(ext.width/2.0+12);
            cairo_move_to(ctx,x,9);
            cairo_line_to(ctx,x+5.2,12);
            cairo_line_to(ctx,x+5.2,18);
            cairo_line_to(ctx,x,21);
            cairo_line_to(ctx,x-5.2,18);
            cairo_line_to(ctx,x-5.2,12);
            cairo_close_path(ctx);
            cairo_fill(ctx);
        }
    }
    cairo_surface_flush(ms);
    XShapeCombineMask(d,b->window,ShapeBounding,0,0,mask,ShapeSet);
    cairo_destroy(mc); cairo_surface_destroy(ms); XFreePixmap(d,mask);
    cairo_destroy(c); cairo_surface_destroy(surface);
}

int main(void) {
    Display *d = XOpenDisplay(NULL);
    if (!d) return 1;
    int event, error;
    if (!XShapeQueryExtension(d,&event,&error)) return 1;
    XSetErrorHandler(disappearing_window);
    Window root = DefaultRootWindow(d);
    Atom list = XInternAtom(d,"_NET_CLIENT_LIST",False);
    Banner banners[64] = {0};
    for (;;) {
        Atom type; int format; unsigned long count, rest; unsigned char *data = NULL;
        if (XGetWindowProperty(d,root,list,0,65536,False,XA_WINDOW,&type,&format,&count,&rest,&data)==Success && type==XA_WINDOW) {
            Window *windows = (Window*)data;
            for (int i=0;i<64;i++) if (banners[i].parent) {
                unsigned long j=0;
                while (j<count && windows[j]!=banners[i].parent) j++;
                if (j==count) { XDestroyWindow(d,banners[i].window); if(banners[i].title) XDestroyWindow(d,banners[i].title); if(banners[i].badge) XDestroyWindow(d,banners[i].badge); banners[i]=(Banner){0}; }
            }
            for (unsigned long j=0;j<count;j++) {
                Window parent=windows[j]; XClassHint cl={0};
                if (!XGetClassHint(d,parent,&cl)) continue;
                int match=cl.res_class && !strcasecmp(cl.res_class,"Chatgpt");
                XFree(cl.res_class); XFree(cl.res_name);
                if (!match) continue;
                XWindowAttributes a;
                if (!XGetWindowAttributes(d,parent,&a) || a.map_state!=IsViewable) continue;
                int i=0;
                while(i<64 && banners[i].parent!=parent) i++;
                if(i==64) { i=0; while(i<64 && banners[i].parent) i++; }
                if(i==64) continue;
                Banner *b=&banners[i];
                int width=a.width/3; if(width>510)width=510;
                if(width<140) { if(b->window)XUnmapWindow(d,b->window); if(b->title)XUnmapWindow(d,b->title); if(b->badge)XUnmapWindow(d,b->badge); continue; }
                if (!b->window) {
                    b->parent=parent;
                    XSetWindowAttributes attrs={.override_redirect=True,.background_pixel=0};
                    b->window=XCreateWindow(d,parent,0,0,width,30,0,CopyFromParent,InputOutput,CopyFromParent,CWOverrideRedirect|CWBackPixel,&attrs);
                    XShapeCombineRectangles(d,b->window,ShapeInput,0,0,NULL,0,ShapeSet,Unsorted);
                    XStoreName(d,b->window,"Codex launcher banner");
                }
                if(!b->title) {
                    b->title=XCreateSimpleWindow(d,parent,0,1,width,30,0,0,0);
                    XShapeCombineRectangles(d,b->title,ShapeInput,0,0,NULL,0,ShapeSet,Unsorted);
                    XStoreName(d,b->title,"Codex title banner");
                }
                XMoveResizeWindow(d,b->title,(a.width-width)/2,1,width,30);
                XMapRaised(d,b->title);
                Banner title={.window=b->title,.width=width};
                paint(d,&title,a.visual);
                int left=(a.width-width)/2, top=1, x,y,right,bottom;
                unsigned long selected=0;
                char effort[24]="", state[4096]; int located=0;
                const char *runtime=getenv("XDG_RUNTIME_DIR");
                if(runtime && snprintf(state,sizeof(state),"%s/codex-composer-layout",runtime)<(int)sizeof(state)) {
                    struct stat st;
                    FILE *f=fopen(state,"r");
                    if(f) {
                        located=fstat(fileno(f),&st)==0 && time(NULL)-st.st_mtime<5 &&
                            fscanf(f,"%lu %d %d %d %d %23s",&selected,&x,&y,&right,&bottom,effort)==6 &&
                            selected==parent && x>=0 && right<=a.width && y>=34 && bottom<=a.height;
                        fclose(f);
                    }
                }
                if(located) {
                    left=x; width=right-x; top=y-32;
                    if(!b->badge) {
                        b->badge=XCreateSimpleWindow(d,parent,0,0,116,16,0,0,0);
                        XShapeCombineRectangles(d,b->badge,ShapeInput,0,0,NULL,0,ShapeSet,Unsorted);
                        XStoreName(d,b->badge,"Codex composer effort");
                    }
                    XMoveWindow(d,b->badge,right-116,bottom+16<=a.height?bottom:a.height-16);
                    XMapRaised(d,b->badge);
                    cairo_surface_t *sf=cairo_xlib_surface_create(d,b->badge,a.visual,116,16);
                    cairo_t *cr=cairo_create(sf);
                    cairo_set_source_rgb(cr,.16,.17,.18);cairo_paint(cr);
                    cairo_set_source_rgb(cr,.88,.89,.90);cairo_set_font_size(cr,11);
                    char label[48];
                    if (!strncmp(effort,"native-",7))
                        snprintf(label,sizeof(label),"Effort: %s",effort+7);
                    else
                        snprintf(label,sizeof(label),"Auto effort: %s",strcmp(effort,"pending")?effort:"—");
                    cairo_move_to(cr,8,12);cairo_show_text(cr,label);cairo_destroy(cr);cairo_surface_destroy(sf);
                } else { if(b->badge) XUnmapWindow(d,b->badge); XUnmapWindow(d,b->window); continue; }
                b->width=width;
                XMoveResizeWindow(d,b->window,left,top,width,30);
                XMapRaised(d,b->window); paint(d,b,a.visual);
            }
        }
        if(data)XFree(data);
        XFlush(d); sleep(1);
    }
}

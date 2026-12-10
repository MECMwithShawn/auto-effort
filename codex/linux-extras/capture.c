#include <X11/Xlib.h>
#include <X11/extensions/Xcomposite.h>
#include <cairo/cairo-xlib.h>
#include <stdio.h>
#include <stdlib.h>
static cairo_status_t emit(void *unused,const unsigned char *p,unsigned int n){
    (void)unused; return fwrite(p,1,n,stdout)==n?CAIRO_STATUS_SUCCESS:CAIRO_STATUS_WRITE_ERROR;
}
int main(int argc,char **argv){
    Display *d=XOpenDisplay(NULL); if(!d || argc!=2)return 1;
    Window w=strtoul(argv[1],NULL,10); XWindowAttributes a;
    if(!XGetWindowAttributes(d,w,&a)||a.map_state!=IsViewable)return 1;
    // Sample the renderer beneath the overlay so the banner cannot mask the
    // composer edge used to position it on the next pass.
    Window root,parent,*children=NULL; unsigned int count=0;
    if(XQueryTree(d,w,&root,&parent,&children,&count)){
        for(unsigned int i=0;i<count;i++){
            XWindowAttributes child;
            if(XGetWindowAttributes(d,children[i],&child) && child.map_state==IsViewable &&
               child.class==InputOutput && child.x==0 && child.y==0 &&
               child.width==a.width && child.height==a.height){w=children[i];a=child;break;}
        }
        XFree(children);
    }
    XCompositeRedirectWindow(d,w,CompositeRedirectAutomatic);
    Pixmap pix=XCompositeNameWindowPixmap(d,w);
    cairo_surface_t *s=cairo_xlib_surface_create(d,pix,a.visual,a.width,a.height);
    int error=cairo_surface_write_to_png_stream(s,emit,NULL);
    cairo_surface_destroy(s); XFreePixmap(d,pix); XCloseDisplay(d);return error!=0;
}

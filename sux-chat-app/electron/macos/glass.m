// Mask only the material, leaving Electron's title bar and hit testing alone.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <string.h>

static char materialKey;
static napi_value update(napi_env env, napi_callback_info info) {
  size_t count = 4, length = 0;
  napi_value args[4], result;
  void *bytes = NULL;
  double x, top, bottom;
  if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 4 ||
      napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void *) ||
      napi_get_value_double(env, args[1], &x) != napi_ok ||
      napi_get_value_double(env, args[2], &top) != napi_ok ||
      napi_get_value_double(env, args[3], &bottom) != napi_ok || ![NSThread isMainThread]) {
    napi_throw_error(env, NULL, "Invalid glass arguments");
    return NULL;
  }
  void *ptr;
  memcpy(&ptr, bytes, sizeof(ptr));
  NSView *host = ((__bridge NSView *)ptr).window.contentView;
  if (!host) {
    napi_throw_error(env, NULL, "Missing window content view");
    return NULL;
  }
  NSVisualEffectView *glass = objc_getAssociatedObject(host, &materialKey);
  if (!glass) {
    glass = [[NSVisualEffectView alloc] initWithFrame:host.bounds];
    glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glass.material = NSVisualEffectMaterialHUDWindow;
    glass.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    glass.state = NSVisualEffectStateActive;
    [host addSubview:glass positioned:NSWindowBelow relativeTo:nil];
    objc_setAssociatedObject(host, &materialKey, glass, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  NSSize size = host.bounds.size;
  glass.maskImage = x == 1 ? nil : [NSImage imageWithSize:size flipped:YES drawingHandler:^BOOL(NSRect r) {
    CGFloat edge = round(size.width * x);
    [[NSColor whiteColor] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(0, 0, edge, size.height) xRadius:12 yRadius:12] fill];
    NSRect ear = NSMakeRect(edge-14, round(size.height*top), size.width-edge+14, round(size.height*(bottom-top)));
    [[NSBezierPath bezierPathWithRoundedRect:ear xRadius:14 yRadius:14] fill];
    return YES;
  }];
  napi_get_boolean(env, glass.window == host.window && (x == 1 || glass.maskImage != nil), &result);
  return result;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "update", NAPI_AUTO_LENGTH, update, NULL, &fn);
  napi_set_named_property(env, exports, "update", fn);
  return exports;
}

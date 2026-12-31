// System-wide now playing for the notch.
//
// Music and Spotify expose AppleScript, but a video in Safari or Chrome does
// not. macOS itself knows what is playing, in the private MediaRemote
// framework. It is loaded at run time (never linked) so a Mac that restricts
// it simply gets an empty answer instead of a failed launch.

#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <dispatch/dispatch.h>
#import <dlfcn.h>
#import <stdlib.h>
#import <string.h>

typedef void (*LantasGetInfo)(dispatch_queue_t, void (^)(CFDictionaryRef));
typedef void (*LantasGetPid)(dispatch_queue_t, void (^)(int));
typedef void (*LantasGetPlaying)(dispatch_queue_t, void (^)(Boolean));
typedef Boolean (*LantasSendCommand)(unsigned int, id);
typedef void (*LantasSetElapsed)(double);

static LantasGetInfo get_info;
static LantasGetPid get_pid;
static LantasGetPlaying get_playing;
static LantasSendCommand send_command;
static LantasSetElapsed set_elapsed;
static dispatch_once_t load_once;

static void load_media_remote(void) {
    dispatch_once(&load_once, ^{
        void *handle = dlopen(
            "/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote",
            RTLD_LAZY);
        if (handle == NULL) return;
        get_info = (LantasGetInfo)dlsym(handle, "MRMediaRemoteGetNowPlayingInfo");
        get_pid = (LantasGetPid)dlsym(handle, "MRMediaRemoteGetNowPlayingApplicationPID");
        get_playing = (LantasGetPlaying)dlsym(
            handle, "MRMediaRemoteGetNowPlayingApplicationIsPlaying");
        send_command = (LantasSendCommand)dlsym(handle, "MRMediaRemoteSendCommand");
        set_elapsed = (LantasSetElapsed)dlsym(handle, "MRMediaRemoteSetElapsedTime");
    });
}

static NSDictionary *fetch_info(void) {
    if (!get_info) return nil;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block NSDictionary *result = nil;
    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
    get_info(queue, ^(CFDictionaryRef raw) {
        if (raw != NULL) result = [(__bridge NSDictionary *)raw copy];
        dispatch_semaphore_signal(done);
    });
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 1200 * NSEC_PER_MSEC));
    return result;
}

static int fetch_pid(void) {
    if (!get_pid) return 0;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block int result = 0;
    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
    get_pid(queue, ^(int value) {
        result = value;
        dispatch_semaphore_signal(done);
    });
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_MSEC));
    return result;
}

static BOOL fetch_playing(void) {
    if (!get_playing) return NO;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block BOOL result = NO;
    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
    get_playing(queue, ^(Boolean value) {
        result = value ? YES : NO;
        dispatch_semaphore_signal(done);
    });
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_MSEC));
    return result;
}

static NSString *text_value(NSDictionary *info, NSString *key) {
    id value = info[key];
    return [value isKindOfClass:[NSString class]] ? value : @"";
}

static double number_value(NSDictionary *info, NSString *key) {
    id value = info[key];
    return [value isKindOfClass:[NSNumber class]] ? [value doubleValue] : 0.0;
}

/** The real Mac app name, or a readable name from the bundle id. */
static NSString *app_name_for_pid(int pid) {
    if (pid > 0) {
        NSRunningApplication *running =
            [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if (running.localizedName.length > 0) return running.localizedName;
    }
    return @"";
}

/**
 * One JSON object, or NULL when nothing is playing. The artwork is inline as a
 * data URL: the notch is a WKWebView, and a file path or an https URL would
 * either be blocked or be a second fetch.
 */
char *lantas_now_playing_json(void) {
    load_media_remote();
    NSDictionary *info = fetch_info();
    if (info == nil) return NULL;

    NSString *title = text_value(info, @"kMRMediaRemoteNowPlayingInfoTitle");
    if (title.length == 0) return NULL;
    NSString *artist = text_value(info, @"kMRMediaRemoteNowPlayingInfoArtist");
    NSString *album = text_value(info, @"kMRMediaRemoteNowPlayingInfoAlbum");
    double duration = number_value(info, @"kMRMediaRemoteNowPlayingInfoDuration");
    double elapsed = number_value(info, @"kMRMediaRemoteNowPlayingInfoElapsedTime");
    NSNumber *rate = info[@"kMRMediaRemoteNowPlayingInfoPlaybackRate"];
    BOOL playing = fetch_playing();
    if (rate != nil && [rate isKindOfClass:[NSNumber class]]) {
        // Some players report playback through the rate and leave the flag off.
        if (rate.doubleValue > 0.01) playing = YES;
    }

    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"app"] = app_name_for_pid(fetch_pid());
    payload[@"playing"] = @(playing);
    payload[@"title"] = title;
    payload[@"artist"] = artist;
    payload[@"album"] = album;
    payload[@"position"] = @(elapsed > 0 ? elapsed : 0);
    payload[@"duration"] = @(duration > 0 ? duration : 0);

    id artwork = info[@"kMRMediaRemoteNowPlayingInfoArtworkData"];
    if ([artwork isKindOfClass:[NSData class]]) {
        NSData *data = (NSData *)artwork;
        // The notch asks every five seconds. A 240 KB cover is already
        // generous, and a 900 KB one would cross the IPC bridge as a 1.2 MB
        // string each time.
        if (data.length > 0 && data.length < 240000) {
            NSString *mime = text_value(info, @"kMRMediaRemoteNowPlayingInfoArtworkMIMEType");
            if (mime.length == 0) mime = @"image/jpeg";
            NSString *base64 = [data base64EncodedStringWithOptions:0];
            payload[@"artwork"] =
                [NSString stringWithFormat:@"data:%@;base64,%@", mime, base64];
        }
    }
    if (payload[@"artwork"] == nil) payload[@"artwork"] = @"";

    NSData *json = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (json == nil) return NULL;
    NSString *text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (text == nil) return NULL;
    return strdup(text.UTF8String);
}

void lantas_media_free(char *value) {
    if (value != NULL) free(value);
}

/** 0 play, 1 pause, 2 toggle, 4 next, 5 previous. */
int lantas_media_command(int command) {
    load_media_remote();
    if (send_command == NULL) return 0;
    send_command((unsigned int)command, nil);
    return 1;
}

int lantas_media_seek(double seconds) {
    load_media_remote();
    if (set_elapsed == NULL) return 0;
    set_elapsed(seconds);
    return 1;
}

/**
 * The camera housing, in points. macOS 12 and newer split the menu bar into
 * the area left and right of the notch, so the gap between them is the real
 * notch width. A display without a notch reports 0, and the app keeps its
 * standard bar.
 */
/**
 * Cursor in screen points, origin at the top left of the primary display.
 * The notch's fixed canvas is transparent almost everywhere, so Rust polls
 * this to let clicks through except over the visible shape.
 */
int lantas_mouse_down(void) {
    return ([NSEvent pressedMouseButtons] & 1) != 0;
}

/** 1 while a Finder drag carrying files is in flight, 0 otherwise. */
int lantas_drag_has_files(void) {
    @autoreleasepool {
        NSPasteboard *pasteboard = [NSPasteboard pasteboardWithName:NSPasteboardNameDrag];
        NSArray *types = [pasteboard types];
        if (types == nil) return 0;
        if ([types containsObject:NSPasteboardTypeFileURL] ||
            [types containsObject:NSFilenamesPboardType]) {
            return 1;
        }
        return 0;
    }
}

void lantas_cursor_position(double *x, double *y) {
    if (x != NULL) *x = 0;
    if (y != NULL) *y = 0;
    CGEventRef event = CGEventCreate(NULL);
    if (event == NULL) return;
    CGPoint point = CGEventGetLocation(event);
    CFRelease(event);
    if (x != NULL) *x = point.x;
    if (y != NULL) *y = point.y;
}

void lantas_notch_metrics(double *notch_width, double *top_inset) {
    if (notch_width != NULL) *notch_width = 0;
    if (top_inset != NULL) *top_inset = 0;
    if (@available(macOS 12.0, *)) {
        NSScreen *screen = [NSScreen screens].firstObject;
        if (screen == nil) return;
        NSRect left = screen.auxiliaryTopLeftArea;
        NSRect right = screen.auxiliaryTopRightArea;
        CGFloat total = screen.frame.size.width;
        if (left.size.width > 0 && right.size.width > 0) {
            CGFloat width = total - left.size.width - right.size.width;
            if (width > 80 && width < 420 && notch_width != NULL) {
                *notch_width = width;
            }
        }
        if (top_inset != NULL) *top_inset = screen.safeAreaInsets.top;
    }
}

/* ------------------------------------------------------------------ *
 * Notch drag and drop
 *
 * Adapted from Coucou's FileDropNSView
 * (NotchBuddy/Sources/App/FileDropView.swift) and the drag destination setup
 * in IslandWindowController.swift. Coucou is Copyright (c) 2026 Louis Raillé
 * and is used under the MIT License; see THIRD_PARTY_NOTICES.md.
 *
 * A native AppKit view is registered as the notch's dragging destination.
 * The webview never receives a Finder drag while the window is
 * click-through, so drops are read here and sent to the page as events.
 * The same happens in reverse for dragging a shelf item out: the webview
 * cannot start a file drag, so AppKit starts an NSDraggingSession for it.
 * ------------------------------------------------------------------ */

typedef void (*LantasDropCallback)(int phase, const char *paths_json);
typedef void (*LantasDragEndCallback)(void);

static LantasDropCallback g_drop_callback = NULL;
static LantasDragEndCallback g_drag_end_callback = NULL;
static NSMutableArray *g_drag_sources = nil;

@interface LantasDropView : NSView
@end

/** The file paths on a drag pasteboard, as Coucou reads them. */
static NSArray<NSString *> *lantas_file_paths_from_pasteboard(NSPasteboard *pasteboard) {
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    NSArray *urls = [pasteboard readObjectsForClasses:@[[NSURL class]]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
    for (id entry in urls) {
        if (![entry isKindOfClass:[NSURL class]]) continue;
        NSURL *url = (NSURL *)entry;
        if (url.isFileURL && url.path.length > 0) [paths addObject:url.path];
    }
    if (paths.count == 0) {
        NSArray *legacy = [pasteboard propertyListForType:NSFilenamesPboardType];
        if ([legacy isKindOfClass:[NSArray class]]) {
            for (id entry in legacy) {
                if ([entry isKindOfClass:[NSString class]] && [(NSString *)entry length] > 0) {
                    [paths addObject:(NSString *)entry];
                }
            }
        }
    }
    return paths;
}

@implementation LantasDropView

// The view only exists to receive drags. Clicks pass straight through to the
// webview underneath it.
- (NSView *)hitTest:(NSPoint)point {
    return nil;
}

// AppKit's private drag destination lookup. WKWebView claims its whole frame
// through this method even when hitTest: returns nil, so the drop view answers
// it too and wins as the drag destination. The point is in the superview's
// coordinates, the same as hitTest:.
- (id)_hitTest:(NSPoint *)point dragTypes:(id)types {
    if (point == NULL || !NSPointInRect(*point, self.frame)) return nil;
    if (![types respondsToSelector:@selector(containsObject:)]) return nil;
    BOOL files = [types containsObject:NSPasteboardTypeFileURL] ||
                 [types containsObject:NSFilenamesPboardType];
    return files ? self : nil;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return NO;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    if (g_drop_callback != NULL) g_drop_callback(1, "[]");
    return NSDragOperationCopy;
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    return NSDragOperationCopy;
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
    if (g_drop_callback != NULL) g_drop_callback(0, "[]");
}

- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)sender {
    return YES;
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSArray<NSString *> *valid = lantas_file_paths_from_pasteboard([sender draggingPasteboard]);
    NSData *json = [NSJSONSerialization dataWithJSONObject:valid options:0 error:nil];
    NSString *text = json != nil
        ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]
        : @"[]";
    if (g_drop_callback != NULL) {
        g_drop_callback(2, text.UTF8String != NULL ? text.UTF8String : "[]");
    }
    return valid.count > 0;
}

@end

@interface LantasDragSource : NSObject <NSDraggingSource>
@end

@implementation LantasDragSource

- (NSDragOperation)draggingSession:(NSDraggingSession *)session
    sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return context == NSDraggingContextOutsideApplication
        ? NSDragOperationCopy
        : NSDragOperationNone;
}

- (BOOL)ignoreModifierKeysForDraggingSession:(NSDraggingSession *)session {
    return YES;
}

- (void)draggingSession:(NSDraggingSession *)session
    endedAtPoint:(NSPoint)screenPoint
    operation:(NSDragOperation)operation {
    if (g_drag_end_callback != NULL) g_drag_end_callback();
    if (g_drag_sources != nil) [g_drag_sources removeObject:self];
}

@end

void lantas_install_drop_view(void *window_ptr, LantasDropCallback callback) {
    g_drop_callback = callback;
    if (window_ptr == NULL) return;
    NSWindow *window = (__bridge NSWindow *)window_ptr;
    NSView *content = [window contentView];
    if (content == nil) return;
    for (NSView *child in [content.subviews copy]) {
        if ([child isKindOfClass:[LantasDropView class]]) [child removeFromSuperview];
    }
    LantasDropView *view = [[LantasDropView alloc] initWithFrame:content.bounds];
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [view registerForDraggedTypes:@[NSFilenamesPboardType, NSPasteboardTypeFileURL]];
    [content addSubview:view positioned:NSWindowAbove relativeTo:nil];
}

int lantas_drag_files(void *window_ptr, const char *paths_json, LantasDragEndCallback on_end) {
    g_drag_end_callback = on_end;
    if (window_ptr == NULL || paths_json == NULL) return 0;
    NSWindow *window = (__bridge NSWindow *)window_ptr;
    NSView *view = [window contentView];
    if (view == nil) return 0;
    NSData *json = [NSData dataWithBytes:paths_json length:strlen(paths_json)];
    NSArray *paths = [NSJSONSerialization JSONObjectWithData:json options:0 error:nil];
    if (![paths isKindOfClass:[NSArray class]] || paths.count == 0) return 0;

    // AppKit wants a mouse event for this window. The pointer handler still
    // has one while the button is down; otherwise make one at the cursor.
    NSEvent *event = [NSApp currentEvent];
    BOOL usable = event != nil && event.window == window &&
        (event.type == NSEventTypeLeftMouseDown ||
         event.type == NSEventTypeLeftMouseDragged ||
         event.type == NSEventTypeLeftMouseUp);
    NSPoint windowPoint;
    if (usable) {
        windowPoint = event.locationInWindow;
    } else {
        windowPoint = [window mouseLocationOutsideOfEventStream];
        event = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDragged
                                   location:windowPoint
                              modifierFlags:0
                                  timestamp:[[NSProcessInfo processInfo] systemUptime]
                               windowNumber:window.windowNumber
                                    context:nil
                                eventNumber:0
                                 clickCount:1
                                   pressure:1.0];
    }
    if (event == nil) return 0;

    NSPoint point = [view convertPoint:windowPoint fromView:nil];
    NSWorkspace *workspace = [NSWorkspace sharedWorkspace];
    NSMutableArray<NSDraggingItem *> *items = [NSMutableArray array];
    CGFloat size = 56.0;
    NSUInteger index = 0;
    for (id entry in paths) {
        if (![entry isKindOfClass:[NSString class]]) continue;
        NSString *path = (NSString *)entry;
        NSURL *url = [NSURL fileURLWithPath:path];
        NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:url];
        NSImage *icon = [workspace iconForFile:path];
        if (icon != nil) {
            NSImage *copy = [icon copy];
            copy.size = NSMakeSize(size, size);
            CGFloat shift = MIN(index, 6) * 5.0;
            NSRect frame = NSMakeRect(point.x - size / 2.0 + shift,
                                      point.y - size / 2.0 - shift,
                                      size, size);
            [item setDraggingFrame:frame contents:copy];
        }
        [items addObject:item];
        index += 1;
        if (index >= 12) break;
    }
    if (items.count == 0) return 0;
    if (g_drag_sources == nil) g_drag_sources = [NSMutableArray array];
    LantasDragSource *source = [[LantasDragSource alloc] init];
    [g_drag_sources addObject:source];
    NSDraggingSession *session = [view beginDraggingSessionWithItems:items event:event source:source];
    if (session == nil) {
        [g_drag_sources removeObject:source];
        return 0;
    }
    session.animatesToStartingPositionsOnCancelOrFail = YES;
    return 1;
}

/** Writes the real Finder icon for a path as a small PNG. */
int lantas_write_file_icon(const char *path, const char *out_png) {
    if (path == NULL || out_png == NULL) return 0;
    @autoreleasepool {
        NSString *file = [NSString stringWithUTF8String:path];
        NSImage *icon = [[NSWorkspace sharedWorkspace] iconForFile:file];
        if (icon == nil) return 0;
        NSImage *copy = [icon copy];
        copy.size = NSMakeSize(160, 160);
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
            initWithBitmapDataPlanes:NULL
                          pixelsWide:160
                          pixelsHigh:160
                       bitsPerSample:8
                     samplesPerPixel:4
                            hasAlpha:YES
                            isPlanar:NO
                      colorSpaceName:NSDeviceRGBColorSpace
                         bytesPerRow:0
                        bitsPerPixel:0];
        if (rep == nil) return 0;
        [NSGraphicsContext saveGraphicsState];
        [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:rep]];
        [copy drawInRect:NSMakeRect(0, 0, 160, 160)
               fromRect:NSZeroRect
              operation:NSCompositingOperationSourceOver
               fraction:1.0];
        [NSGraphicsContext restoreGraphicsState];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        NSString *out = [NSString stringWithUTF8String:out_png];
        return [png writeToFile:out atomically:YES] ? 1 : 0;
    }
}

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

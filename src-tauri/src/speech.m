// Lantas Live speech: microphone dictation and spoken replies on macOS.
//
// The dictation design (AVAudioEngine tap, SFSpeechRecognizer partial results,
// on-device recognition when the Mac supports it, and audio level events for
// endpointing) is adapted from OpenSkydive's Voice.swift and SpeechSource.swift.
// OpenSkydive is Copyright (c) 2026 Nafis Faysal and is used under the MIT
// License; see THIRD_PARTY_NOTICES.md.
//
// No audio is written to disk. The recognizer receives buffers only while a
// Live request is being dictated, and the tap is removed as soon as it ends.

#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <Speech/Speech.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef void (*LantasSpeechEvent)(const char *json);

static LantasSpeechEvent g_event = NULL;
static AVAudioEngine *g_engine = nil;
static SFSpeechRecognizer *g_recognizer = nil;
static SFSpeechAudioBufferRecognitionRequest *g_request = nil;
static SFSpeechRecognitionTask *g_task = nil;
static AVSpeechSynthesizer *g_voice = nil;
static id g_voice_delegate = nil;
static BOOL g_stopping = NO;
static BOOL g_active = NO;
static double g_lastLevelAt = 0;
static unsigned long g_generation = 0;

/** Sends one JSON event to the Rust side. Safe on any thread. */
static void speech_emit(NSString *type, NSString *text, NSString *message) {
    if (g_event == NULL) return;
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"type"] = type;
    if (text != nil) payload[@"text"] = text;
    if (message != nil) payload[@"message"] = message;
    NSData *json = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (json == nil) return;
    NSString *line = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (line == nil) return;
    g_event(line.UTF8String);
}

/** A 0..1 RMS reading from one audio tap buffer, at most about 16 times a second. */
static void speech_emit_level(float rms) {
    if (g_event == NULL) return;
    NSString *line = [NSString stringWithFormat:@"{\"type\":\"level\",\"rms\":%.5f}", rms];
    g_event(line.UTF8String);
}

static void speech_remove_tap(void) {
    if (g_engine == nil) return;
    @try {
        [g_engine.inputNode removeTapOnBus:0];
    } @catch (NSException *exception) {
        (void)exception;
        /* the tap was never installed, or the input device went away */
    }
    [g_engine stop];
    g_engine = nil;
}

static void speech_clear_request(void) {
    g_request = nil;
    g_task = nil;
    g_stopping = NO;
    g_active = NO;
}

/** Installs the audio tap and starts one recognition task. */
static void speech_begin_audio(void) {
    if (!g_active) return;
    AVAudioEngine *engine = [[AVAudioEngine alloc] init];
    AVAudioInputNode *input = engine.inputNode;
    AVAudioFormat *format = [input outputFormatForBus:0];
    if (format == nil || format.channelCount == 0 || format.sampleRate <= 0) {
        speech_emit(@"error", nil, @"Connect a microphone to use voice.");
        speech_clear_request();
        return;
    }

    SFSpeechAudioBufferRecognitionRequest *request =
        [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    request.shouldReportPartialResults = YES;
    if (@available(macOS 10.15, *)) {
        if (g_recognizer.supportsOnDeviceRecognition) {
            // On-device when the Mac can do it: private, and faster to start.
            request.requiresOnDeviceRecognition = YES;
        }
    }
    g_engine = engine;
    g_request = request;
    g_stopping = NO;
    g_lastLevelAt = 0;

    [input installTapOnBus:0
                bufferSize:1024
                    format:format
                     block:^(AVAudioPCMBuffer *buffer, AVAudioTime *when) {
        // The tap runs on the audio thread. Read the request once so a stop on
        // the main thread cannot release it halfway through the append.
        SFSpeechAudioBufferRecognitionRequest *current = g_request;
        if (current == nil || buffer == nil || buffer.frameLength == 0) return;
        [current appendAudioPCMBuffer:buffer];
        if (g_event == NULL) return;
        float *samples = buffer.floatChannelData[0];
        if (samples == NULL) return;
        NSUInteger count = buffer.frameLength;
        double sum = 0.0;
        for (NSUInteger index = 0; index < count; index += 1) {
            double value = samples[index];
            sum += value * value;
        }
        float rms = (float)sqrt(sum / (double)count);
        double now = [[NSProcessInfo processInfo] systemUptime];
        if (now - g_lastLevelAt >= 0.06) {
            g_lastLevelAt = now;
            speech_emit_level(rms);
        }
    }];

    unsigned long generation = g_generation;
    g_task = [g_recognizer
        recognitionTaskWithRequest:request
                     resultHandler:^(SFSpeechRecognitionResult *result, NSError *error) {
        // Results arrive on an internal queue. Hop to the main queue so every
        // field above is read and changed in one place.
        dispatch_async(dispatch_get_main_queue(), ^{
            if (generation != g_generation) return;
            if (result != nil) {
                NSString *text = result.bestTranscription.formattedString;
                if (text == nil) text = @"";
                speech_emit(result.isFinal ? @"final" : @"partial", text, nil);
                if (result.isFinal) {
                    speech_remove_tap();
                    speech_clear_request();
                    return;
                }
            }
            if (error != nil) {
                NSInteger code = error.code;
                if (code == 301) {
                    // Canceled by a newer turn or by cancel().
                    speech_emit(@"final", @"", nil);
                } else if (code == 1110) {
                    // No speech was heard before the request ended.
                    if (g_stopping) {
                        speech_emit(@"final", @"", nil);
                    } else {
                        speech_emit(@"error", nil, @"No speech was detected. Try again.");
                    }
                } else if (code == 201 || code == 202 || code == 203) {
                    speech_emit(@"error", nil,
                                @"Speech recognition is not available right now.");
                } else {
                    speech_emit(@"error", nil,
                                error.localizedDescription ?: @"Speech recognition failed.");
                }
                speech_remove_tap();
                speech_clear_request();
            }
        });
    }];

    NSError *startError = nil;
    [engine prepare];
    if (![engine startAndReturnError:&startError]) {
        speech_remove_tap();
        [g_task cancel];
        speech_clear_request();
        speech_emit(@"error", nil,
                    startError.localizedDescription ?: @"Could not start the microphone.");
        return;
    }
    speech_emit(@"ready", nil, nil);
}

/** Asks for microphone and speech access, then starts capturing on the main queue. */
static void speech_authorize_and_start(NSString *locale) {
    unsigned long generation = g_generation;
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                             completionHandler:^(BOOL micGranted) {
        if (generation != g_generation) return;
        if (!micGranted) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (generation != g_generation) return;
                speech_clear_request();
                speech_emit(@"error", nil,
                            @"Microphone access is off. Allow Lantas in System Settings → "
                            @"Privacy & Security → Microphone.");
            });
            return;
        }
        [SFSpeechRecognizer requestAuthorization:^(
                                  SFSpeechRecognizerAuthorizationStatus status) {
            if (generation != g_generation) return;
            if (status != SFSpeechRecognizerAuthorizationStatusAuthorized) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (generation != g_generation) return;
                    speech_clear_request();
                    speech_emit(@"error", nil,
                                @"Allow Speech Recognition in System Settings → Privacy & "
                                @"Security → Speech Recognition to use voice.");
                });
                return;
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                if (generation != g_generation) return;
                SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc]
                    initWithLocale:[[NSLocale alloc] initWithLocaleIdentifier:locale]];
                if (recognizer == nil || !recognizer.isAvailable) {
                    speech_clear_request();
                    speech_emit(@"error", nil,
                                @"Speech recognition is not available right now. Check your "
                                @"connection or locale.");
                    return;
                }
                g_recognizer = recognizer;
                g_active = YES;
                speech_begin_audio();
            });
        }];
    }];
}

/** Registers the Rust callback that receives every event as JSON. */
void lantas_speech_set_event(LantasSpeechEvent event) {
    g_event = event;
}

/** Starts listening in the given locale, e.g. "en-US". */
void lantas_speech_start(const char *locale) {
    NSString *tag = (locale != NULL) ? [NSString stringWithUTF8String:locale] : @"en-US";
    if (tag == nil || tag.length == 0) tag = @"en-US";
    NSString *chosen = tag;
    dispatch_async(dispatch_get_main_queue(), ^{
        g_generation += 1;
        speech_remove_tap();
        if (g_task != nil) [g_task cancel];
        speech_clear_request();
        g_active = YES;
        speech_emit(@"starting", nil, nil);
        speech_authorize_and_start(chosen);
    });
}

/** Ends the utterance and lets the recognizer return its final words. */
void lantas_speech_stop(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!g_active) return;
        g_stopping = YES;
        speech_remove_tap();
        SFSpeechAudioBufferRecognitionRequest *request = g_request;
        if (request != nil) [request endAudio];
        speech_emit(@"stopping", nil, nil);
    });
}

/** Drops the current utterance and its audio without waiting for a result. */
void lantas_speech_cancel(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        g_generation += 1;
        speech_remove_tap();
        if (g_task != nil) [g_task cancel];
        speech_clear_request();
        speech_emit(@"canceled", nil, nil);
    });
}

/* ------------------------------------------------------------------ *\
 * Spoken replies
 *
 * The free voice uses the Mac's own AVSpeechSynthesizer voices, so it needs
 * no key and works offline. Enhanced and Premium voices (installed by the
 * user in System Settings > Accessibility > Spoken Content) are real neural
 * voices; the app lists every installed voice and lets the user pick one and
 * tune rate and pitch.
 *\* ------------------------------------------------------------------ */

/** Reports the end of a spoken reply so a voice chat can reopen the mic. */
@interface LantasSpeechDelegate : NSObject <AVSpeechSynthesizerDelegate>
@end

@implementation LantasSpeechDelegate
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer
 didFinishSpeechUtterance:(AVSpeechUtterance *)utterance {
    (void)synthesizer;
    (void)utterance;
    speech_emit(@"speak_end", nil, nil);
}
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer
 didCancelSpeechUtterance:(AVSpeechUtterance *)utterance {
    (void)synthesizer;
    (void)utterance;
    speech_emit(@"speak_end", nil, nil);
}
@end

/** 0 default, 1 enhanced, 2 premium (macOS 13+). */
static NSInteger lantas_voice_quality_rank(AVSpeechSynthesisVoice *voice) {
    if (voice == nil) return 0;
    if (@available(macOS 13.0, *)) {
        if (voice.quality == AVSpeechSynthesisVoiceQualityPremium) return 2;
    }
    if (voice.quality == AVSpeechSynthesisVoiceQualityEnhanced) return 1;
    return 0;
}

static NSString *lantas_voice_quality_label(AVSpeechSynthesisVoice *voice) {
    NSInteger rank = lantas_voice_quality_rank(voice);
    if (rank >= 2) return @"premium";
    if (rank == 1) return @"enhanced";
    return @"default";
}

static NSString *lantas_voice_gender_label(AVSpeechSynthesisVoice *voice) {
    if (voice == nil) return @"unspecified";
    switch (voice.gender) {
        case AVSpeechSynthesisVoiceGenderMale: return @"male";
        case AVSpeechSynthesisVoiceGenderFemale: return @"female";
        default: return @"unspecified";
    }
}

/** The best installed voice for the user's preferred language. */
static AVSpeechSynthesisVoice *lantas_best_default_voice(void) {
    NSString *preferred = [NSLocale preferredLanguages].firstObject ?: @"";
    NSString *current = [AVSpeechSynthesisVoice currentLanguageCode] ?: @"";
    if (preferred.length == 0) preferred = current;
    if (preferred.length == 0) preferred = @"en-US";
    NSString *prefix = [[preferred componentsSeparatedByString:@"-"] firstObject] ?: preferred;
    if (prefix.length == 0) prefix = preferred;
    NSString *prefixDash = [[prefix lowercaseString] stringByAppendingString:@"-"];

    AVSpeechSynthesisVoice *best = nil;
    NSInteger bestScore = -1;
    for (AVSpeechSynthesisVoice *voice in [AVSpeechSynthesisVoice speechVoices]) {
        NSString *lang = voice.language ?: @"";
        NSInteger languageScore = 0;
        if ([lang caseInsensitiveCompare:preferred] == NSOrderedSame) {
            languageScore = 2;
        } else if ([[lang lowercaseString] hasPrefix:prefixDash] ||
                   [lang caseInsensitiveCompare:prefix] == NSOrderedSame) {
            languageScore = 1;
        } else {
            continue;
        }
        NSInteger score = languageScore * 10 + lantas_voice_quality_rank(voice);
        if (score > bestScore) {
            bestScore = score;
            best = voice;
        }
    }
    if (best != nil) return best;
    AVSpeechSynthesisVoice *fallback = [AVSpeechSynthesisVoice voiceWithLanguage:preferred];
    if (fallback != nil) return fallback;
    return [AVSpeechSynthesisVoice voiceWithLanguage:@"en-US"];
}

/**
 * Lists every installed voice as JSON. The returned string is malloc'd and
 * the caller frees it with free(). Shape:
 * [{"id","name","language","quality":"default|enhanced|premium","gender"}]
 */
char *lantas_speech_voices(void) {
    NSArray<AVSpeechSynthesisVoice *> *all = [AVSpeechSynthesisVoice speechVoices];
    NSString *preferred = [NSLocale preferredLanguages].firstObject ?: @"";
    NSString *current = [AVSpeechSynthesisVoice currentLanguageCode] ?: @"";
    if (preferred.length == 0) preferred = current;
    NSString *preferredBase = [[preferred componentsSeparatedByString:@"-"] firstObject] ?: @"";
    if (preferredBase.length == 0) preferredBase = preferred;
    NSString *currentBase = [[current componentsSeparatedByString:@"-"] firstObject] ?: @"";
    NSString *preferredPrefix = [preferredBase lowercaseString];
    NSString *currentPrefix = [currentBase lowercaseString];

    NSArray<AVSpeechSynthesisVoice *> *sorted = [all sortedArrayUsingComparator:^NSComparisonResult(
        id objA, id objB) {
        AVSpeechSynthesisVoice *a = (AVSpeechSynthesisVoice *)objA;
        AVSpeechSynthesisVoice *b = (AVSpeechSynthesisVoice *)objB;
        NSString *langA = a.language ?: @"";
        NSString *langB = b.language ?: @"";
        NSInteger rankA = 3;
        NSInteger rankB = 3;
        if ([langA caseInsensitiveCompare:preferred] == NSOrderedSame) rankA = 0;
        else if (current.length > 0 && [langA caseInsensitiveCompare:current] == NSOrderedSame) rankA = 1;
        else if (preferredPrefix.length > 0 && [[langA lowercaseString] hasPrefix:preferredPrefix]) rankA = 1;
        else if (currentPrefix.length > 0 && [[langA lowercaseString] hasPrefix:currentPrefix]) rankA = 2;
        if ([langB caseInsensitiveCompare:preferred] == NSOrderedSame) rankB = 0;
        else if (current.length > 0 && [langB caseInsensitiveCompare:current] == NSOrderedSame) rankB = 1;
        else if (preferredPrefix.length > 0 && [[langB lowercaseString] hasPrefix:preferredPrefix]) rankB = 1;
        else if (currentPrefix.length > 0 && [[langB lowercaseString] hasPrefix:currentPrefix]) rankB = 2;
        if (rankA != rankB) return rankA < rankB ? NSOrderedAscending : NSOrderedDescending;
        NSInteger qualityA = lantas_voice_quality_rank(a);
        NSInteger qualityB = lantas_voice_quality_rank(b);
        if (qualityA != qualityB) return qualityA > qualityB ? NSOrderedAscending : NSOrderedDescending;
        NSString *nameA = a.name ?: a.identifier ?: @"";
        NSString *nameB = b.name ?: b.identifier ?: @"";
        NSComparisonResult byName = [nameA localizedCaseInsensitiveCompare:nameB];
        if (byName != NSOrderedSame) return byName;
        NSString *idA = a.identifier ?: @"";
        NSString *idB = b.identifier ?: @"";
        return [idA compare:idB];
    }];

    NSMutableArray *items = [NSMutableArray arrayWithCapacity:sorted.count];
    for (AVSpeechSynthesisVoice *voice in sorted) {
        NSMutableDictionary *item = [NSMutableDictionary dictionary];
        item[@"id"] = voice.identifier ?: @"";
        item[@"name"] = voice.name ?: voice.identifier ?: @"Voice";
        item[@"language"] = voice.language ?: @"";
        item[@"quality"] = lantas_voice_quality_label(voice);
        item[@"gender"] = lantas_voice_gender_label(voice);
        [items addObject:item];
    }

    NSData *json = [NSJSONSerialization dataWithJSONObject:items options:0 error:nil];
    if (json == nil) return strdup("[]");
    NSString *text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    if (text == nil) return strdup("[]");
    const char *utf8 = text.UTF8String;
    if (utf8 == NULL) return strdup("[]");
    return strdup(utf8);
}

/**
 * Speaks a reply. voice_id may be NULL or empty for the best default voice.
 * rate is a 1.0 multiplier (clamped 0.5..1.7), pitch is a 1.0 multiplier
 * (clamped 0.5..2.0). A new call stops whatever is speaking right away.
 */
void lantas_speech_say(const char *text, const char *voice_id, float rate, float pitch) {
    if (text == NULL) return;
    NSString *line = [NSString stringWithUTF8String:text];
    if (line == nil || line.length == 0) return;
    NSString *wanted = nil;
    if (voice_id != NULL) {
        NSString *raw = [NSString stringWithUTF8String:voice_id];
        if (raw != nil && raw.length > 0) wanted = raw;
    }
    float speed = rate;
    if (!(speed > 0.0f)) speed = 1.0f;
    if (speed < 0.5f) speed = 0.5f;
    if (speed > 1.7f) speed = 1.7f;
    float tone = pitch;
    if (!(tone > 0.0f)) tone = 1.0f;
    if (tone < 0.5f) tone = 0.5f;
    if (tone > 2.0f) tone = 2.0f;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (g_voice == nil) {
            g_voice = [[AVSpeechSynthesizer alloc] init];
            g_voice_delegate = [[LantasSpeechDelegate alloc] init];
            g_voice.delegate = (id<AVSpeechSynthesizerDelegate>)g_voice_delegate;
        }
        if (g_voice.isSpeaking) {
            [g_voice stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
        }
        AVSpeechUtterance *utterance = [AVSpeechUtterance speechUtteranceWithString:line];
        AVSpeechSynthesisVoice *voice = nil;
        if (wanted.length > 0) {
            voice = [AVSpeechSynthesisVoice voiceWithIdentifier:wanted];
        }
        if (voice == nil) voice = lantas_best_default_voice();
        if (voice != nil) utterance.voice = voice;
        float spokenRate = AVSpeechUtteranceDefaultSpeechRate * speed;
        if (spokenRate < AVSpeechUtteranceMinimumSpeechRate) {
            spokenRate = AVSpeechUtteranceMinimumSpeechRate;
        }
        if (spokenRate > AVSpeechUtteranceMaximumSpeechRate) {
            spokenRate = AVSpeechUtteranceMaximumSpeechRate;
        }
        utterance.rate = spokenRate;
        utterance.pitchMultiplier = tone;
        [g_voice speakUtterance:utterance];
    });
}

/** Stops a spoken reply in progress. */
void lantas_speech_stop_speaking(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (g_voice != nil && g_voice.isSpeaking) {
            [g_voice stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
        }
    });
}

/* ------------------------------------------------------------------ *\
 * Permissions for the Lantas permission window
 *
 * The goal is the same as Freefall's onboarding permission page: read the
 * real macOS status without prompting, and ask once when the user presses the
 * button. 0 = not asked, 1 = restricted, 2 = denied, 3 = allowed.
\* ------------------------------------------------------------------ */

int lantas_permission_mic_status(void) {
    switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]) {
        case AVAuthorizationStatusAuthorized: return 3;
        case AVAuthorizationStatusDenied: return 2;
        case AVAuthorizationStatusRestricted: return 1;
        case AVAuthorizationStatusNotDetermined: return 0;
    }
    return 0;
}

/** Shows the macOS microphone prompt once; the window polls the new status. */
void lantas_permission_mic_request(void) {
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                              completionHandler:^(BOOL granted) { (void)granted; }];
}

int lantas_permission_speech_status(void) {
    switch ([SFSpeechRecognizer authorizationStatus]) {
        case SFSpeechRecognizerAuthorizationStatusAuthorized: return 3;
        case SFSpeechRecognizerAuthorizationStatusDenied: return 2;
        case SFSpeechRecognizerAuthorizationStatusRestricted: return 1;
        case SFSpeechRecognizerAuthorizationStatusNotDetermined: return 0;
    }
    return 0;
}

/** Shows the macOS speech recognition prompt once. */
void lantas_permission_speech_request(void) {
    [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
        (void)status;
    }];
}

/** Opens the microphone for one moment: 1 when the audio engine starts, 0 when not. */
int lantas_permission_mic_test(void) {
    if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] !=
        AVAuthorizationStatusAuthorized) {
        return 0;
    }
    AVAudioEngine *engine = [[AVAudioEngine alloc] init];
    AVAudioInputNode *input = engine.inputNode;
    AVAudioFormat *format = [input outputFormatForBus:0];
    if (format == nil || format.channelCount == 0 || format.sampleRate <= 0) return 0;
    NSError *error = nil;
    if (![engine startAndReturnError:&error]) return 0;
    [engine stop];
    return 1;
}

/** 1 when speech recognition is allowed and a recognizer can be created. */
int lantas_permission_speech_test(void) {
    if ([SFSpeechRecognizer authorizationStatus] != SFSpeechRecognizerAuthorizationStatusAuthorized) {
        return 0;
    }
    SFSpeechRecognizer *recognizer =
        [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"en-US"]];
    return recognizer != nil ? 1 : 0;
}

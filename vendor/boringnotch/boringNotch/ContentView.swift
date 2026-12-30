//
//  ContentView.swift
//  boringNotchApp
//
//  Created by Harsh Vardhan Goswami  on 02/08/24
//  Modified by Richard Kunkli on 24/08/2024.
//

import AVFoundation
import Combine
import Defaults
import KeyboardShortcuts
import SwiftUI
import SwiftUIIntrospect

@MainActor
struct ContentView: View {
    @EnvironmentObject var vm: BoringViewModel
    @ObservedObject var webcamManager = WebcamManager.shared

    @ObservedObject var coordinator = BoringViewCoordinator.shared
    @ObservedObject var musicManager = MusicManager.shared
    @ObservedObject var batteryModel = BatteryStatusViewModel.shared
    @ObservedObject var brightnessManager = BrightnessManager.shared
    @ObservedObject var volumeManager = VolumeManager.shared
    @State private var hoverTask: Task<Void, Never>?
    @State private var isHovering: Bool = false
    @State private var anyDropDebounceTask: Task<Void, Never>?

    @State private var gestureProgress: CGFloat = .zero

    @State private var haptics: Bool = false

    @Namespace var albumArtNamespace

    @Default(.useMusicVisualizer) var useMusicVisualizer

    @Default(.showNotHumanFace) var showNotHumanFace
    @ObservedObject private var lantasBridge = LantasBridge.shared
    @ObservedObject private var lantasConceal = LantasConceal.shared
    /// Half-second clock so the collapsed Lantas pill leaves once its Done
    /// line ages out, even when no new bridge update arrives.
    @State private var activityClock = 0

    // Shared interactive spring for movement/resizing to avoid conflicting
    // animations. This is the original Boring Notch feel: a soft, visible
    // open and close instead of a snap.
    private let animationSpring = Animation.interactiveSpring(response: 0.38, dampingFraction: 0.8, blendDuration: 0)

    private let extendedHoverPadding: CGFloat = 30
    private let zeroHeightHoverPadding: CGFloat = 10

    private var topCornerRadius: CGFloat {
       ((vm.notchState == .open) && Defaults[.cornerRadiusScaling])
                ? cornerRadiusInsets.opened.top
                : cornerRadiusInsets.closed.top
    }

    private var currentNotchShape: NotchShape {
        NotchShape(
            topCornerRadius: topCornerRadius,
            bottomCornerRadius: ((vm.notchState == .open) && Defaults[.cornerRadiusScaling])
                ? cornerRadiusInsets.opened.bottom
                : cornerRadiusInsets.closed.bottom
        )
    }

    private var computedChinWidth: CGFloat {
        var chinWidth: CGFloat = vm.closedNotchSize.width

        if coordinator.expandingView.type == .battery && coordinator.expandingView.show
            && vm.notchState == .closed && Defaults[.showPowerStatusNotifications]
        {
            chinWidth = 640
        } else if (!coordinator.expandingView.show || coordinator.expandingView.type == .music)
            && vm.notchState == .closed && (musicManager.isPlaying || !musicManager.isPlayerIdle)
            && coordinator.musicLiveActivityEnabled && !vm.hideOnClosed
        {
            chinWidth += (2 * max(0, vm.effectiveClosedNotchHeight - 12) + 20)
        } else if !coordinator.expandingView.show && vm.notchState == .closed
            && (!musicManager.isPlaying && musicManager.isPlayerIdle) && Defaults[.showNotHumanFace]
            && !vm.hideOnClosed
        {
            chinWidth += (2 * max(0, vm.effectiveClosedNotchHeight - 12) + 20)
        }

        return chinWidth
    }

    var body: some View {
        // Calculate scale based on gesture progress only
        let gestureScale: CGFloat = {
            guard gestureProgress != 0 else { return 1.0 }
            let scaleFactor = 1.0 + gestureProgress * 0.01
            return max(0.6, scaleFactor)
        }()
        
        ZStack(alignment: .top) {
            VStack(spacing: 0) {
                // The height frame sits BEFORE the black fill and the clip, so
                // the black surface itself is exactly as tall as the notch on
                // every frame of the spring. The content is pinned to the top
                // and revealed by the growing clip, instead of the surface
                // snapping to its new size first and the frame catching up.
                let mainLayout = NotchLayout()
                    .frame(
                        height: vm.notchState == .open ? vm.notchSize.height : nil,
                        alignment: .top
                    )
                    .frame(alignment: .top)
                    .padding(
                        .horizontal,
                        vm.notchState == .open
                        ? Defaults[.cornerRadiusScaling]
                        ? (cornerRadiusInsets.opened.top) : (cornerRadiusInsets.opened.bottom)
                        : cornerRadiusInsets.closed.bottom
                    )
                    .padding([.horizontal, .bottom], vm.notchState == .open ? 12 : 0)
                    .background(Color.black)
                    .clipShape(currentNotchShape)
                    // No drop shadow around the notch: the dark halo read as a
                    // black shade under it and cost a blur pass on every
                    // hover and resize. The surface stays one pure black;
                    // every control is ink only, with no tinted fills.
                    .padding(
                        .bottom,
                        vm.effectiveClosedNotchHeight == 0 ? 10 : 0
                    )
                
                mainLayout
                    .conditionalModifier(true) { view in
                        let openAnimation = Animation.spring(response: 0.42, dampingFraction: 0.8, blendDuration: 0)
                        let closeAnimation = Animation.spring(response: 0.45, dampingFraction: 1.0, blendDuration: 0)
                        
                        return view
                            .animation(vm.notchState == .open ? openAnimation : closeAnimation, value: vm.notchState)
                            // A tab change can ask for a taller or shorter
                            // notch. Spring the surface to the new height too,
                            // using the same open or close spring as the state.
                            .animation(
                                vm.notchState == .open
                                    ? openAnimation
                                    : closeAnimation,
                                value: vm.notchSize
                            )
                            .animation(.smooth, value: gestureProgress)
                    }
                    .contentShape(Rectangle())
                    .onHover { hovering in
                        handleHover(hovering)
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .lantasPointerOnNotch)) { _ in
                        // The pointer came onto the drawn notch. This drives
                        // hover too, so a fast move that lands on the notch
                        // still opens it.
                        if !lantasConceal.concealed {
                            handleHover(true)
                        }
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .lantasPointerOffNotch)) { _ in
                        handleHover(false)
                    }
                    .conditionalModifier(vm.notchState == .closed && !collapsedActive) { view in
                        // Only the closed notch opens on click. While the notch
                        // is open the tab buttons and controls must receive
                        // every click themselves, and the collapsed Lantas
                        // pill has its own buttons (orb, text, Stop).
                        view.onTapGesture {
                            doOpen()
                        }
                    }
                    .conditionalModifier(Defaults[.enableGestures]) { view in
                        view
                            .panGesture(direction: .down) { translation, phase in
                                handleDownGesture(translation: translation, phase: phase)
                            }
                    }
                    .conditionalModifier(Defaults[.closeGestureEnabled] && Defaults[.enableGestures]) { view in
                        view
                            .panGesture(direction: .up) { translation, phase in
                                handleUpGesture(translation: translation, phase: phase)
                            }
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .sharingDidFinish)) { _ in
                        if vm.notchState == .open && !isHovering && !vm.isBatteryPopoverActive {
                            hoverTask?.cancel()
                            hoverTask = Task {
                                try? await Task.sleep(for: .milliseconds(100))
                                guard !Task.isCancelled else { return }
                                await MainActor.run {
                                    if self.vm.notchState == .open && !self.isHovering && !self.vm.isBatteryPopoverActive && !SharingStateManager.shared.preventNotchClose {
                                        withAnimation(animationSpring) {
                                            self.vm.close()
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .onChange(of: vm.notchState) { _, newState in
                        // open() and close() already set the right height, so
                        // this only syncs the helper window. It must not touch
                        // notchSize, or the open/close spring would be cut short.
                        resizeNotchWindows()
                        if newState == .closed && isHovering {
                            withAnimation {
                                isHovering = false
                            }
                        }
                    }
                    .onChange(of: lantasBridge.approval?.id) { _, newId in
                        // A new approval bubble takes the Lantas tab when the
                        // deck is already open.
                        if newId != nil, vm.notchState == .open {
                            coordinator.currentView = .coucou
                        }
                        syncNotchLayout()
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .lantasNotchCollapseRequested)) { _ in
                        if vm.notchState == .open {
                            withAnimation(animationSpring) {
                                vm.close()
                            }
                        }
                    }
                    .onReceive(coordinator.$currentView.dropFirst()) { _ in
                        // Switching between the Lantas tab and the other tabs
                        // changes the notch height with the same soft spring.
                        syncNotchLayout()
                    }
                    .onChange(of: vm.isBatteryPopoverActive) {
                        if !vm.isBatteryPopoverActive && !isHovering && vm.notchState == .open && !SharingStateManager.shared.preventNotchClose {
                            hoverTask?.cancel()
                            hoverTask = Task {
                                try? await Task.sleep(for: .milliseconds(100))
                                guard !Task.isCancelled else { return }
                                await MainActor.run {
                                    if !self.vm.isBatteryPopoverActive && !self.isHovering && self.vm.notchState == .open && !SharingStateManager.shared.preventNotchClose {
                                        withAnimation(animationSpring) {
                                            self.vm.close()
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .sensoryFeedback(.alignment, trigger: haptics)
                    .contextMenu {
                        Button("Settings") {
                            DispatchQueue.main.async {
                                LantasBridge.openSettings()
                            }
                        }
                        .keyboardShortcut(KeyEquivalent(","), modifiers: .command)
                        //                    Button("Edit") { // Doesnt work....
                        //                        let dn = DynamicNotch(content: EditPanelView())
                        //                        dn.toggle()
                        //                    }
                        //                    .keyboardShortcut("E", modifiers: .command)
                    }
                if vm.chinHeight > 0 {
                    // Invisible hover room under the notch. Clear, never a
                    // tinted black block over the app below.
                    Rectangle()
                        .fill(Color.clear)
                        .frame(width: computedChinWidth, height: vm.chinHeight)
                }
            }
            // Tell the helper where the drawn notch is, so its big
            // transparent window lets clicks through everywhere else.
            .background(NotchHitReporter())
        }
        .padding(.bottom, 8)
        .frame(maxWidth: windowSize.width, maxHeight: windowSize.height, alignment: .top)
        // Offscreen compositing and a scale of 1.0 keep text soft and add a
        // render pass on every frame, so they only exist during a swipe.
        .conditionalModifier(gestureProgress != 0) { view in
            view
                .compositingGroup()
                .scaleEffect(x: gestureScale, y: gestureScale, anchor: .top)
                .animation(.smooth, value: gestureProgress)
        }
        .background(dragDetector)
        .preferredColorScheme(.dark)
        .environmentObject(vm)
        .task(id: collapsedActive) {
            // Tick only while the collapsed Lantas pill is on screen, so its
            // Done line leaves after six seconds. An idle notch runs no timer.
            guard collapsedActive else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled else { return }
                activityClock &+= 1
            }
        }
        .onChange(of: lantasConceal.revealedAtTop) { _, revealed in
            // The pointer reached the top edge while the notch was hidden for
            // the front app: bring the notch down and open it.
            if revealed && vm.notchState == .closed {
                doOpen()
            }
        }
        .onChange(of: lantasConceal.concealed) { _, concealed in
            // A chosen app came to the front: fold the open notch away too,
            // and drop any hover that was about to open it.
            if concealed {
                hoverTask?.cancel()
                if isHovering {
                    withAnimation(animationSpring) { isHovering = false }
                }
                if vm.notchState == .open {
                    withAnimation(animationSpring) {
                        vm.close()
                    }
                }
            }
        }
        .onChange(of: vm.anyDropZoneTargeting) { _, isTargeted in
            anyDropDebounceTask?.cancel()

            if isTargeted {
                if vm.notchState == .closed {
                    coordinator.currentView = .shelf
                    doOpen()
                }
                return
            }

            anyDropDebounceTask = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled else { return }

                if vm.dropEvent {
                    vm.dropEvent = false
                    return
                }

                vm.dropEvent = false
                if !SharingStateManager.shared.preventNotchClose {
                    withAnimation(animationSpring) {
                        vm.close()
                    }
                }
            }
        }
    }

    @ViewBuilder
    func NotchLayout() -> some View {
        let collapsedActive = self.collapsedActive
        VStack(alignment: .leading) {
            VStack(alignment: .leading) {
                if coordinator.helloAnimationRunning {
                    Spacer()
                    HelloAnimation(onFinish: {
                        vm.closeHello()
                    }).frame(
                        width: getClosedNotchSize().width,
                        height: 80
                    )
                    .padding(.top, 40)
                    Spacer()
                } else {
                    if vm.notchState == .closed, let approval = lantasBridge.approval {
                        // A waiting approval hangs from the notch, below the
                        // camera cutout, inside the notch window. It slides
                        // down from the top edge and goes back up when it
                        // leaves; it never floats in a second window.
                        LantasApprovalBubbleView(approval: approval)
                            .padding(.top, vm.effectiveClosedNotchHeight + 8)
                            .padding(.bottom, 6)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .transition(.lantasFromTop)
                    } else if vm.notchState == .closed && collapsedActive {
                        // The collapsed AI pill is part of the notch: the
                        // thinking orb, the current step or what Lantas is
                        // doing, and Stop. It slides down from the top edge.
                        LantasCollapsedNotchView()
                            .transition(.lantasFromTop)
                    } else if coordinator.expandingView.type == .battery && coordinator.expandingView.show
                        && vm.notchState == .closed && Defaults[.showPowerStatusNotifications]
                    {
                        HStack(spacing: 0) {
                            HStack {
                                Text(batteryModel.statusText)
                                    .font(.subheadline)
                                    .foregroundStyle(.white)
                            }

                            Rectangle()
                                .fill(.black)
                                .frame(width: vm.closedNotchSize.width + 10)

                            HStack {
                                BoringBatteryView(
                                    batteryWidth: 30,
                                    isCharging: batteryModel.isCharging,
                                    isInLowPowerMode: batteryModel.isInLowPowerMode,
                                    isPluggedIn: batteryModel.isPluggedIn,
                                    levelBattery: batteryModel.levelBattery,
                                    isForNotification: true
                                )
                            }
                            .frame(width: 76, alignment: .trailing)
                        }
                        .frame(height: vm.effectiveClosedNotchHeight, alignment: .center)
                      } else if coordinator.sneakPeek.show && Defaults[.inlineHUD] && (coordinator.sneakPeek.type != .music) && (coordinator.sneakPeek.type != .battery) && vm.notchState == .closed {
                          InlineHUD(type: $coordinator.sneakPeek.type, value: $coordinator.sneakPeek.value, icon: $coordinator.sneakPeek.icon, hoverAnimation: $isHovering, gestureProgress: $gestureProgress)
                              .transition(.opacity)
                      } else if (!coordinator.expandingView.show || coordinator.expandingView.type == .music) && vm.notchState == .closed && (musicManager.isPlaying || !musicManager.isPlayerIdle) && coordinator.musicLiveActivityEnabled && !vm.hideOnClosed {
                          MusicLiveActivity()
                              .frame(alignment: .center)
                      } else if !coordinator.expandingView.show && vm.notchState == .closed && (!musicManager.isPlaying && musicManager.isPlayerIdle) && Defaults[.showNotHumanFace] && !vm.hideOnClosed  {
                          BoringFaceAnimation()
                       } else if vm.notchState == .open {
                           BoringHeader()
                               .frame(height: max(24, vm.effectiveClosedNotchHeight))
                               .opacity(gestureProgress != 0 ? 1.0 - min(abs(gestureProgress) * 0.1, 0.3) : 1.0)
                       } else {
                           Rectangle().fill(.clear).frame(width: vm.closedNotchSize.width - 20, height: vm.effectiveClosedNotchHeight)
                       }

                      if coordinator.sneakPeek.show {
                          if (coordinator.sneakPeek.type != .music) && (coordinator.sneakPeek.type != .battery) && !Defaults[.inlineHUD] && vm.notchState == .closed {
                              SystemEventIndicatorModifier(
                                  eventType: $coordinator.sneakPeek.type,
                                  value: $coordinator.sneakPeek.value,
                                  icon: $coordinator.sneakPeek.icon,
                                  sendEventBack: { newVal in
                                      switch coordinator.sneakPeek.type {
                                      case .volume:
                                          VolumeManager.shared.setAbsolute(Float32(newVal))
                                      case .brightness:
                                          BrightnessManager.shared.setAbsolute(value: Float32(newVal))
                                      default:
                                          break
                                      }
                                  }
                              )
                              .padding(.bottom, 10)
                              .padding(.leading, 4)
                              .padding(.trailing, 8)
                          }
                          // Old sneak peek music
                          else if coordinator.sneakPeek.type == .music {
                              if vm.notchState == .closed && !vm.hideOnClosed && Defaults[.sneakPeekStyles] == .standard {
                                  HStack(alignment: .center) {
                                      Image(systemName: "music.note")
                                      GeometryReader { geo in
                                          MarqueeText(.constant(musicManager.songTitle + " - " + musicManager.artistName),  textColor: Defaults[.playerColorTinting] ? Color(nsColor: musicManager.avgColor).ensureMinimumBrightness(factor: 0.6) : .gray, minDuration: 1, frameWidth: geo.size.width)
                                      }
                                  }
                                  .foregroundStyle(.gray)
                                  .padding(.bottom, 10)
                              }
                          }
                      }
                  }
              }
              .conditionalModifier((coordinator.sneakPeek.show && (coordinator.sneakPeek.type == .music) && vm.notchState == .closed && !vm.hideOnClosed && Defaults[.sneakPeekStyles] == .standard) || (coordinator.sneakPeek.show && (coordinator.sneakPeek.type != .music) && (vm.notchState == .closed))) { view in
                  view
                      .fixedSize()
              }
              .zIndex(2)
            if vm.notchState == .open {
                ZStack(alignment: .top) {
                    switch coordinator.currentView {
                    case .home:
                        NotchHomeView(albumArtNamespace: albumArtNamespace)
                    case .coucou:
                        CoucouTabView()
                    case .clipboard:
                        LantasClipboardView()
                    case .shelf:
                        ShelfView()
                    }
                }
                .id(coordinator.currentView)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                // Up or down only, never a fade. The page drops in from the
                // top edge while the black surface grows, slides back up when
                // the notch closes, and on a tab switch the old page slides up
                // as the new one slides down. The tab buttons live in the
                // header, outside this view, so they keep their clicks.
                .transition(
                    .asymmetric(
                        insertion: .move(edge: .top),
                        removal: .move(edge: .top)
                    )
                    .animation(.spring(response: 0.38, dampingFraction: 0.86, blendDuration: 0))
                )
                .zIndex(1)
                .allowsHitTesting(vm.notchState == .open)
                .opacity(gestureProgress != 0 ? 1.0 - min(abs(gestureProgress) * 0.1, 0.3) : 1.0)
            }
        }
        .onDrop(of: [.fileURL, .url, .utf8PlainText, .plainText, .data], delegate: GeneralDropTargetDelegate(isTargeted: $vm.generalDropTargeting))
        .animation(.spring(response: 0.3, dampingFraction: 0.86, blendDuration: 0), value: collapsedActive)
        .animation(.spring(response: 0.3, dampingFraction: 0.86, blendDuration: 0), value: lantasBridge.approval?.id)
        .animation(.spring(response: 0.38, dampingFraction: 0.86, blendDuration: 0), value: coordinator.currentView)
    }

    @ViewBuilder
    func BoringFaceAnimation() -> some View {
        HStack {
            HStack {
                Rectangle()
                    .fill(.clear)
                    .frame(
                        width: max(0, vm.effectiveClosedNotchHeight - 12),
                        height: max(0, vm.effectiveClosedNotchHeight - 12)
                    )
                Rectangle()
                    .fill(.black)
                    .frame(width: vm.closedNotchSize.width - 20)
                MinimalFaceFeatures()
            }
        }.frame(
            height: vm.effectiveClosedNotchHeight,
            alignment: .center
        )
    }

    @ViewBuilder
    func MusicLiveActivity() -> some View {
        HStack {
            Image(nsImage: musicManager.albumArt)
                .resizable()
                .clipped()
                .clipShape(
                    RoundedRectangle(
                        cornerRadius: MusicPlayerImageSizes.cornerRadiusInset.closed)
                )
                .matchedGeometryEffect(id: "albumArt", in: albumArtNamespace)
                .frame(
                    width: max(0, vm.effectiveClosedNotchHeight - 12),
                    height: max(0, vm.effectiveClosedNotchHeight - 12)
                )

            Rectangle()
                .fill(.black)
                .overlay(
                    HStack(alignment: .top) {
                        if coordinator.expandingView.show
                            && coordinator.expandingView.type == .music
                        {
                            MarqueeText(
                                .constant(musicManager.songTitle),
                                textColor: Defaults[.coloredSpectrogram]
                                    ? Color(nsColor: musicManager.avgColor) : Color.gray,
                                minDuration: 0.4,
                                frameWidth: 100
                            )
                            .opacity(
                                (coordinator.expandingView.show
                                    && Defaults[.sneakPeekStyles] == .inline)
                                    ? 1 : 0
                            )
                            Spacer(minLength: vm.closedNotchSize.width)
                            // Song Artist
                            Text(musicManager.artistName)
                                .lineLimit(1)
                                .truncationMode(.tail)
                                .foregroundStyle(
                                    Defaults[.coloredSpectrogram]
                                        ? Color(nsColor: musicManager.avgColor)
                                        : Color.gray
                                )
                                .opacity(
                                    (coordinator.expandingView.show
                                        && coordinator.expandingView.type == .music
                                        && Defaults[.sneakPeekStyles] == .inline)
                                        ? 1 : 0
                                )
                        }
                    }
                )
                .frame(
                    width: (coordinator.expandingView.show
                        && coordinator.expandingView.type == .music
                        && Defaults[.sneakPeekStyles] == .inline)
                        ? 380
                        : vm.closedNotchSize.width
                            + -cornerRadiusInsets.closed.top
                )

            HStack {
                if useMusicVisualizer {
                    Rectangle()
                        .fill(
                            Defaults[.coloredSpectrogram]
                                ? Color(nsColor: musicManager.avgColor).gradient
                                : Color.gray.gradient
                        )
                        .frame(width: 50, alignment: .center)
                        .matchedGeometryEffect(id: "spectrum", in: albumArtNamespace)
                        .mask {
                            AudioSpectrumView(isPlaying: $musicManager.isPlaying)
                                .frame(width: 16, height: 12)
                        }
                } else {
                    LottieAnimationContainer()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(
                width: max(
                    0,
                    vm.effectiveClosedNotchHeight - 12
                        + gestureProgress / 2
                ),
                height: max(
                    0,
                    vm.effectiveClosedNotchHeight - 12
                ),
                alignment: .center
            )
        }
        .frame(
            height: vm.effectiveClosedNotchHeight,
            alignment: .center
        )
    }

    @ViewBuilder
    var dragDetector: some View {
        if Defaults[.boringShelf] && vm.notchState == .closed {
            Color.clear
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
        .onDrop(of: [.fileURL, .url, .utf8PlainText, .plainText, .data], isTargeted: $vm.dragDetectorTargeting) { providers in
            vm.dropEvent = true
            ShelfStateViewModel.shared.load(providers)
            return true
        }
        } else {
            EmptyView()
        }
    }

    private func doOpen() {
        // Hovering or clicking the collapsed Thinking/Done pill opens the
        // normal notch (Home, with the media controls and tabs). The AI tab is
        // one click away in the tab bar; it is never forced on the user.
        if vm.notchState == .closed && collapsedActive {
            coordinator.lantasAIBar = false
            if coordinator.currentView == .coucou {
                coordinator.currentView = .home
            }
        }
        withAnimation(animationSpring) {
            vm.open()
        }
    }

    /// True while the closed notch shows the Lantas pill: a live voice turn, a
    /// running chat or computer-use turn, a fresh Done line, or the pill the
    /// user collapsed by hand.
    private var collapsedActive: Bool {
        // Read the clock so the pill leaves once its Done line ages out.
        _ = activityClock
        return coordinator.lantasAIBar || LantasCollapsedNotchView.hasActivity
    }

    private var targetNotchSize: CGSize {
        guard vm.notchState == .open else { return vm.notchSize }
        if coordinator.currentView == .coucou {
            // The AI tab stays one small line. Only a waiting approval card
            // (a prepared email, a command that needs an OK) makes it taller.
            return lantasBridge.approval != nil
                ? lantasApprovalNotchSize
                : lantasNotchSizeFor(closedHeight: vm.closedNotchSize.height)
        }
        return openNotchSize
    }

    /// Sets the open notch height for its tab with the same smooth spring the
    /// notch itself uses. Called for tab switches and approval cards, never
    /// from the open/close state change: open() and close() already carry the
    /// upstream open and close springs.
    private func syncNotchLayout(animated: Bool = true) {
        let target = targetNotchSize
        if vm.notchState == .open, abs(vm.notchSize.height - target.height) > 0.5 {
            if animated {
                withAnimation(.spring(response: 0.34, dampingFraction: 0.85, blendDuration: 0)) {
                    vm.notchSize = target
                }
            } else {
                vm.notchSize = target
            }
        }
        resizeNotchWindows()
    }

    /// The helper window keeps one full-open height the whole time, so the
    /// SwiftUI open and close springs are never clipped by a shrinking window:
    /// the frame grows and shrinks every pixel inside it. Only a waiting
    /// approval card (which hangs below the closed notch) needs more room.
    /// Clicks outside the drawn notch pass through via LantasNotchHit, so the
    /// extra transparent room never blocks the app below. The top edge stays
    /// where the screen put it.
    private func resizeNotchWindows() {
        let height: CGFloat = lantasBridge.approval != nil
            ? lantasApprovalNotchSize.height
            : openNotchSize.height + shadowPadding
        for window in NSApp.windows
        where window is BoringNotchSkyLightWindow || window is BoringNotchWindow {
            let frame = window.frame
            guard abs(frame.height - height) > 0.5 || abs(frame.width - windowSize.width) > 0.5 else { continue }
            var next = frame
            next.size = NSSize(width: windowSize.width, height: height)
            // While concealed the window sits above the top edge; a resize
            // keeps it there so it never peeks back in.
            let screenTop = lantasConceal.screenTop(for: window)
                ?? (window.screen ?? LantasScreen.primary())?.frame.maxY
                ?? frame.maxY
            next.origin = NSPoint(
                x: frame.midX - next.size.width / 2,
                y: lantasConceal.concealed ? screenTop : screenTop - height
            )
            window.setFrame(next, display: true)
        }
    }

    // MARK: - Hover Management

    private func handleHover(_ hovering: Bool) {
        // Only the Hello intro itself blocks hover. `firstLaunch` stays set
        // until the intro reports back, so checking it here could disable
        // hover-to-open for good when the intro never finished.
        if coordinator.helloAnimationRunning { return }
        hoverTask?.cancel()
        
        if hovering {
            withAnimation(animationSpring) {
                isHovering = true
            }
            
            if vm.notchState == .closed && Defaults[.enableHaptics] {
                haptics.toggle()
            }
            
            guard vm.notchState == .closed,
                  !coordinator.sneakPeek.show,
                  Defaults[.openNotchOnHover] else { return }
            
            hoverTask = Task {
                // Hover opens the notch at once; the saved hover time only
                // adds a tiny debounce so a pointer passing the edge stays quiet.
                let delay = min(max(Defaults[.minimumHoverDuration], 0), 0.03)
                try? await Task.sleep(for: .milliseconds(Int((delay * 1000).rounded())))
                guard !Task.isCancelled else { return }
                
                await MainActor.run {
                    guard self.vm.notchState == .closed,
                          self.isHovering,
                          !self.coordinator.sneakPeek.show else { return }
                    
                    self.doOpen()
                }
            }
        } else {
            hoverTask = Task {
                // A short grace period: moving between a tab button and the
                // page, or across the notch edge, must not snap it shut.
                try? await Task.sleep(for: .milliseconds(260))
                guard !Task.isCancelled else { return }
                
                await MainActor.run {
                    // A hover exit can arrive while the pointer is still on
                    // the notch (the notch window flips its hit testing while
                    // it grows). Trust the real pointer position before
                    // closing, so the notch never shuts under the cursor.
                    if self.lantasConceal.pointerIsOnNotch {
                        withAnimation(animationSpring) {
                            self.isHovering = true
                        }
                        return
                    }
                    withAnimation(animationSpring) {
                        self.isHovering = false
                    }
                    
                    if self.vm.notchState == .open && !self.vm.isBatteryPopoverActive && !SharingStateManager.shared.preventNotchClose {
                        withAnimation(animationSpring) {
                            self.vm.close()
                        }
                    }
                }
            }
        }
    }

    // MARK: - Gesture Handling

    private func handleDownGesture(translation: CGFloat, phase: NSEvent.Phase) {
        guard vm.notchState == .closed else { return }

        if phase == .ended {
            withAnimation(animationSpring) { gestureProgress = .zero }
            return
        }

        withAnimation(animationSpring) {
            gestureProgress = (translation / Defaults[.gestureSensitivity]) * 20
        }

        if translation > Defaults[.gestureSensitivity] {
            if Defaults[.enableHaptics] {
                haptics.toggle()
            }
            withAnimation(animationSpring) {
                gestureProgress = .zero
            }
            doOpen()
        }
    }

    private func handleUpGesture(translation: CGFloat, phase: NSEvent.Phase) {
        guard vm.notchState == .open && !vm.isHoveringCalendar else { return }

        withAnimation(animationSpring) {
            gestureProgress = (translation / Defaults[.gestureSensitivity]) * -20
        }

        if phase == .ended {
            withAnimation(animationSpring) {
                gestureProgress = .zero
            }
        }

        if translation > Defaults[.gestureSensitivity] {
            if !SharingStateManager.shared.preventNotchClose {
                withAnimation(animationSpring) {
                    isHovering = false
                    gestureProgress = .zero
                    vm.close()
                }
            } else {
                withAnimation(animationSpring) {
                    isHovering = false
                }
            }

            if Defaults[.enableHaptics] {
                haptics.toggle()
            }
        }
    }
}

struct FullScreenDropDelegate: DropDelegate {
    @Binding var isTargeted: Bool
    let onDrop: () -> Void

    func dropEntered(info _: DropInfo) {
        isTargeted = true
    }

    func dropExited(info _: DropInfo) {
        isTargeted = false
    }

    func performDrop(info _: DropInfo) -> Bool {
        isTargeted = false
        onDrop()
        return true
    }

}

struct GeneralDropTargetDelegate: DropDelegate {
    @Binding var isTargeted: Bool

    func dropEntered(info: DropInfo) {
        isTargeted = true
    }

    func dropExited(info: DropInfo) {
        isTargeted = false
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        return DropProposal(operation: .cancel)
    }

    func performDrop(info: DropInfo) -> Bool {
        return false
    }
}

#Preview {
    let vm = BoringViewModel()
    vm.open()
    return ContentView()
        .environmentObject(vm)
        .frame(width: vm.notchSize.width, height: vm.notchSize.height)
}

/// Reports the drawn notch's rect in screen coordinates to LantasConceal, so
/// the notch window passes mouse events through outside the drawn notch.
struct NotchHitReporter: NSViewRepresentable {
    func makeNSView(context: Context) -> ReporterView { ReporterView() }

    func updateNSView(_ view: ReporterView, context: Context) {
        LantasNotchHit.shared.view = view
    }

    final class ReporterView: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if window != nil {
                LantasNotchHit.shared.view = self
            } else if LantasNotchHit.shared.view === self {
                LantasNotchHit.shared.view = nil
            }
        }
    }
}

private extension AnyTransition {
    /// Comes down from the notch's top edge, and goes back up when it leaves.
    /// Slide only: no opacity fade.
    static var lantasFromTop: AnyTransition {
        .asymmetric(
            insertion: .move(edge: .top),
            removal: .move(edge: .top)
        )
    }
}

//
//  LantasLiveNotchView.swift
//  The Live panel of the Lantas notch tab. It mirrors Lantas Live in the
//  collapsed notch: computer control on/off, the synced model picker, a
//  command field that sends straight to Lantas Live, and the current voice /
//  wake-word state. Everything here is Lantas; no other product name shows.
//

import SwiftUI

struct LantasLiveNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @State private var command = ""
    @State private var chosenRouteId = ""
    @State private var sentNote = ""

    private var live: LantasLive? {
        bridge.state.live
    }

    private var routes: [LantasRoute] {
        live?.routes ?? []
    }

    private var controlOn: Bool {
        live?.control ?? true
    }

    private var activeRoute: LantasRoute? {
        if !chosenRouteId.isEmpty,
           let chosen = routes.first(where: { $0.id == chosenRouteId }) {
            return chosen
        }
        let model = live?.model ?? ""
        let provider = live?.provider ?? ""
        return routes.first(where: { $0.model == model && $0.provider == provider })
            ?? routes.first(where: { $0.model == model })
            ?? routes.first
    }

    private var modelLabel: String {
        if let route = activeRoute {
            let model = route.model
            let short = model.count > 26 ? String(model.prefix(24)) + "…" : model
            return short
        }
        let model = live?.model ?? ""
        return model.isEmpty ? "Choose model" : model
    }

    private var phaseText: String {
        if let status = live?.status, !status.isEmpty { return status }
        switch (live?.phase ?? "").lowercased() {
        case "listening": return "Listening"
        case "thinking": return "Thinking"
        case "acting": return "Working"
        case "confirming": return "Waiting for you"
        case "error": return "Needs attention"
        default: return (live?.awake ?? false) ? "Ready" : "Standing by"
        }
    }

    private var phaseColor: Color {
        switch (live?.phase ?? "").lowercased() {
        case "listening": return Color(red: 0.38, green: 0.78, blue: 1.0)
        case "thinking", "acting", "confirming": return Color(red: 0.96, green: 0.76, blue: 0.34)
        case "error": return Color(red: 1.0, green: 0.48, blue: 0.48)
        default: return controlOn ? Color(red: 0.45, green: 0.92, blue: 0.58) : Color.white.opacity(0.4)
        }
    }

    private var wakeLabel: String {
        let raw = (live?.wakeWord ?? "lantas").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "Hey Lantas" : "Hey \(raw.prefix(1).uppercased())\(raw.dropFirst())"
    }

    var body: some View {
        VStack(spacing: 5) {
            controlsRow
            commandRow
            footerRow
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear { syncChosenRoute() }
        .onChange(of: live?.model) { _, _ in syncChosenRoute() }
    }

    private func syncChosenRoute() {
        guard chosenRouteId.isEmpty else { return }
        if let route = activeRoute { chosenRouteId = route.id }
    }

    private func selectRoute(_ route: LantasRoute) {
        chosenRouteId = route.id
        LantasBridge.selectLiveModel(route)
        sentNote = "Model: \(route.name)"
    }

    // MARK: - Rows

    private var controlsRow: some View {
        HStack(spacing: 6) {
            HStack(spacing: 5) {
                Circle()
                    .fill(phaseColor)
                    .frame(width: 7, height: 7)
                Text(phaseText)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.9))
                    .lineLimit(1)
                Text("· \(wakeLabel)")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.42))
                    .lineLimit(1)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(Capsule().fill(Color.white.opacity(0.07)))

            Spacer(minLength: 2)

            Button {
                LantasBridge.requestComputerControl(!controlOn)
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: controlOn ? "cursorarrow.click.2" : "cursorarrow")
                        .font(.system(size: 9, weight: .semibold))
                    Text(controlOn ? "Computer control on" : "Computer control off")
                        .font(.system(size: 10, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(controlOn ? Color.black : Color.white.opacity(0.8))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(
                    Capsule().fill(controlOn ? Color(red: 0.52, green: 0.92, blue: 0.70) : Color.white.opacity(0.09))
                )
            }
            .buttonStyle(.plain)
            .help(controlOn ? "Turn computer control off" : "Turn computer control on")

            Menu {
                if routes.isEmpty {
                    Text("No synced models yet. Add or download a model in Lantas.")
                } else {
                    ForEach(routes) { route in
                        Button {
                            selectRoute(route)
                        } label: {
                            if route.id == activeRoute?.id {
                                Label("\(route.name) · \(route.model)", systemImage: "checkmark")
                            } else {
                                Text("\(route.name) · \(route.model)")
                            }
                        }
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "cpu")
                        .font(.system(size: 9, weight: .semibold))
                    Text(modelLabel)
                        .font(.system(size: 10, weight: .semibold))
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 7, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.5))
                }
                .foregroundStyle(Color.white.opacity(0.9))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Capsule().fill(Color.white.opacity(0.09)))
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Model for Lantas Live")
        }
    }

    private var commandRow: some View {
        HStack(spacing: 6) {
            Image(systemName: "waveform")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Color.white.opacity(controlOn ? 0.75 : 0.35))
            TextField("Ask Lantas or tell it what to do…", text: $command)
                .textFieldStyle(.plain)
                .font(.system(size: 11.5))
                .foregroundStyle(Color.white)
                .onSubmit(send)
            if !command.isEmpty {
                Button(action: send) {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(Color.white.opacity(0.9))
                }
                .buttonStyle(.plain)
                .help("Send to Lantas Live")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(Color.white.opacity(0.08))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(Color.white.opacity(0.08), lineWidth: 0.5)
        )
    }

    private var footerRow: some View {
        HStack(spacing: 5) {
            Text(sentNote.isEmpty ? voiceLabel : sentNote)
                .font(.system(size: 9.5))
                .foregroundStyle(Color.white.opacity(0.45))
                .lineLimit(1)
            Spacer(minLength: 2)
            if !controlOn {
                Button {
                    LantasBridge.requestComputerControl(true)
                    sentNote = "Starting Lantas Live…"
                } label: {
                    Text("Start Live")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.85))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .background(Capsule().fill(Color.white.opacity(0.1)))
                }
                .buttonStyle(.plain)
            }
            Button {
                LantasBridge.openLantasApp()
            } label: {
                Text("Open Lantas")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.85))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(Capsule().fill(Color.white.opacity(0.1)))
            }
            .buttonStyle(.plain)
        }
    }

    private var voiceLabel: String {
        let engine = (live?.engine ?? "system").lowercased()
        if engine == "kokoro" { return "Voice: Kokoro on this Mac" }
        if engine == "system" { return "Voice: macOS voice" }
        return "Voice: \(engine)"
    }

    private func send() {
        let text = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        LantasBridge.sendLiveCommand(text)
        command = ""
        sentNote = controlOn ? "Sent to Lantas Live" : "Sent — turn on computer control if Lantas does not answer"
    }
}


/// Compact live status shown inside the collapsed notch while computer
/// control is on: a coloured dot, "Lantas" and the current phase or status.
struct LantasClosedLiveActivity: View {
    @ObservedObject private var bridge = LantasBridge.shared

    var body: some View {
        let live = bridge.state.live
        let control = live?.control ?? false
        let status = (live?.status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let phase = (live?.phase ?? "").lowercased()
        let label: String = !status.isEmpty
            ? status
            : phase == "listening"
                ? "Listening"
                : phase == "thinking"
                    ? "Thinking"
                    : phase == "acting"
                        ? "Working"
                        : phase == "confirming"
                            ? "Waiting for you"
                            : control ? "Ready" : "Off"
        let tone: Color = phase == "listening"
            ? Color(red: 0.38, green: 0.78, blue: 1.0)
            : (phase == "thinking" || phase == "acting" || phase == "confirming")
                ? Color(red: 0.96, green: 0.76, blue: 0.34)
                : phase == "error"
                    ? Color(red: 1.0, green: 0.48, blue: 0.48)
                    : control ? Color(red: 0.45, green: 0.92, blue: 0.58) : Color.white.opacity(0.4)
        HStack(spacing: 5) {
            Circle()
                .fill(tone)
                .frame(width: 6, height: 6)
            Text("Lantas")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.9))
                .lineLimit(1)
            Text(label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.55))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8)
    }
}

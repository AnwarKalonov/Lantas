//
//  CoucouTabView.swift
//  The Coucou tab of the notch: a two-card overview of what the Lantas agents
//  are doing. The left card is the session with the Lantas character and the
//  live steps (Read, Edit, Bash, Search, Done); the right card is the newest
//  changed file as a small diff with its file tabs. When no agent is running
//  it says so and offers to open Lantas.
//
//  The layout follows Coucou's notch overview (MIT, see THIRD_PARTY_NOTICES.md).
//  The character is Lantas's own mascot, not Coucou's.
//

import AppKit
import SwiftUI

struct CoucouTabView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @State private var selectedAgentId: String?
    @State private var fileIndex = 0
    /// 0 = Lantas Live (voice, computer control, model, command), 1 = Activity.
    @State private var section = 0

    private var agents: [LantasAgent] {
        bridge.state.agents ?? []
    }

    private var selected: LantasAgent? {
        if let id = selectedAgentId, let match = agents.first(where: { $0.id == id }) {
            return match
        }
        return agents.first(where: { $0.running }) ?? agents.first
    }

    private var palette: LantasMascotPalette? {
        guard let avatar = bridge.state.avatar, let id = avatar.id else { return nil }
        return LantasMascotPalette(id: id, body: avatar.body, ink: avatar.ink, shadow: avatar.shadow)
    }

    private var characters: Bool {
        bridge.state.characters ?? true
    }

    var body: some View {
        VStack(spacing: 5) {
            sectionBar
            Group {
                if section == 0 {
                    LantasLiveNotchView()
                } else if let agent = selected {
                    overview(agent)
                } else {
                    emptyState
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onChange(of: bridge.openLiveTick) { _, _ in
            section = 0
        }
    }

    private var sectionBar: some View {
        HStack(spacing: 4) {
            sectionButton("Live", icon: "waveform", index: 0)
            sectionButton("Activity", icon: "list.bullet", index: 1)
            Spacer(minLength: 2)
            Button {
                openLantas()
            } label: {
                HStack(spacing: 3) {
                    Image(systemName: "arrow.up.right.square")
                        .font(.system(size: 9, weight: .semibold))
                    Text("Open Lantas")
                        .font(.system(size: 9.5, weight: .semibold))
                }
                .foregroundStyle(Color.white.opacity(0.68))
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(Capsule().fill(Color.white.opacity(0.06)))
            }
            .buttonStyle(.plain)
        }
    }

    private func sectionButton(_ title: String, icon: String, index: Int) -> some View {
        let active = section == index
        return Button {
            section = index
        } label: {
            HStack(spacing: 3) {
                Image(systemName: icon)
                    .font(.system(size: 9, weight: .bold))
                Text(title)
                    .font(.system(size: 9.5, weight: .semibold))
            }
            .foregroundStyle(active ? LantasVoiceStyle.ink : Color.white.opacity(0.5))
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .background(
                Capsule().fill(active ? LantasVoiceStyle.blue : Color.white.opacity(0.045))
            )
        }
        .buttonStyle(.plain)
    }

    // MARK: - Overview

    private func overview(_ agent: LantasAgent) -> some View {
        VStack(spacing: 5) {
            HStack(alignment: .top, spacing: 10) {
                agentCard(agent)
                diffCard(agent)
            }
            if agents.count > 1 {
                agentChips
            }
        }
    }

    private func agentCard(_ agent: LantasAgent) -> some View {
        HStack(alignment: .top, spacing: 9) {
            ZStack(alignment: .bottomTrailing) {
                LantasMascotView(
                    palette: palette,
                    characters: characters,
                    mood: agent.running ? "working" : "success",
                    size: 46
                )
                Circle()
                    .fill(agent.running ? Color.green : Color.white.opacity(0.45))
                    .frame(width: 9, height: 9)
                    .overlay(
                        Circle().stroke(Color.black.opacity(0.65), lineWidth: 1.5)
                    )
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(agent.title.isEmpty ? "Session" : agent.title)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .lineLimit(1)
                    Spacer(minLength: 2)
                    if agents.count > 1 {
                        Text("\(agentNumber(agent)) / \(agents.count)")
                            .font(.system(size: 9, weight: .medium))
                            .foregroundStyle(Color.white.opacity(0.4))
                    }
                }
                HStack(spacing: 4) {
                    Text(agentName(agent))
                        .font(.system(size: 9, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.55))
                        .lineLimit(1)
                    if !agent.model.isEmpty {
                        Text("· \(agent.model)")
                            .font(.system(size: 9))
                            .foregroundStyle(Color.white.opacity(0.35))
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 2)
                if agent.running {
                    stepsList(agent)
                } else {
                    doneSummary(agent)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(9)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color.white.opacity(0.06))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(Color.white.opacity(0.08), lineWidth: 0.5)
        )
    }

    private func stepsList(_ agent: LantasAgent) -> some View {
        let steps = Array((agent.steps ?? []).suffix(4))
        return VStack(alignment: .leading, spacing: 1) {
            if steps.isEmpty {
                HStack(spacing: 5) {
                    ProgressView()
                        .controlSize(.mini)
                        .scaleEffect(0.6)
                        .frame(width: 10, height: 10)
                    Text(agent.preview.isEmpty ? "Working…" : agent.preview)
                        .font(.system(size: 10))
                        .foregroundStyle(Color.white.opacity(0.65))
                        .lineLimit(1)
                }
                .frame(height: 15)
            } else {
                ForEach(Array(steps.enumerated()), id: \.offset) { entry in
                    stepRow(entry.element, isLast: entry.offset == steps.count - 1)
                }
                if let last = steps.last, last.state == "done" {
                    HStack(spacing: 5) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(Color.green.opacity(0.9))
                            .frame(width: 11)
                        Text("Done")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Color.green.opacity(0.9))
                        Spacer(minLength: 0)
                    }
                    .frame(height: 14)
                }
            }
        }
    }

    private func stepRow(_ step: LantasStep, isLast: Bool) -> some View {
        HStack(spacing: 5) {
            Image(systemName: stepIcon(step.kind))
                .font(.system(size: 8.5, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.45))
                .frame(width: 11)
            Text(stepTitle(step))
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(
                    step.state == "error" ? Color.red.opacity(0.9) : Color.white.opacity(0.85)
                )
                .lineLimit(1)
            Spacer(minLength: 2)
            if step.state == "run" && isLast {
                ProgressView()
                    .controlSize(.mini)
                    .scaleEffect(0.55)
                    .frame(width: 10, height: 10)
            } else if step.state == "error" {
                Image(systemName: "xmark")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(Color.red.opacity(0.85))
            } else if step.state == "done" {
                Image(systemName: "checkmark")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.35))
            }
        }
        .frame(height: 14)
    }

    private func doneSummary(_ agent: LantasAgent) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 5) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 10))
                    .foregroundStyle(Color.green)
                Text("Done")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.white)
                if (agent.added ?? 0) > 0 || (agent.removed ?? 0) > 0 {
                    Text("+\(agent.added ?? 0)")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Color.addGreen)
                    Text("−\(agent.removed ?? 0)")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Color.delRed)
                }
            }
            let summary = agentSummary(agent)
            if !summary.isEmpty {
                Text(summary)
                    .font(.system(size: 10))
                    .foregroundStyle(Color.white.opacity(0.6))
                    .lineLimit(2)
            }
        }
    }

    // MARK: - Diff card

    private func diffCard(_ agent: LantasAgent) -> some View {
        let files = agent.files ?? []
        let file = files.isEmpty ? nil : files[min(fileIndex, files.count - 1)]
        return VStack(alignment: .leading, spacing: 0) {
            if let file = file {
                HStack(spacing: 5) {
                    Text(fileExtension(file.name))
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.7))
                        .padding(.horizontal, 4)
                        .padding(.vertical, 1)
                        .background(
                            RoundedRectangle(cornerRadius: 4, style: .continuous)
                                .fill(Color.white.opacity(0.1))
                        )
                    Text(file.name)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .lineLimit(1)
                    Spacer(minLength: 2)
                    if file.added > 0 {
                        Text("+\(file.added)")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Color.addGreen)
                    }
                    if file.removed > 0 {
                        Text("−\(file.removed)")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Color.delRed)
                    }
                }
                .padding(.bottom, 4)
                Rectangle()
                    .fill(Color.white.opacity(0.08))
                    .frame(height: 0.5)
                codeView(file, limit: files.count > 1 ? 4 : 5)
                if files.count > 1 {
                    fileTabs(files)
                }
            } else {
                VStack(spacing: 4) {
                    Image(systemName: "doc.text")
                        .font(.system(size: 15))
                        .foregroundStyle(Color.white.opacity(0.28))
                    Text("No file changes yet")
                        .font(.system(size: 10))
                        .foregroundStyle(Color.white.opacity(0.45))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .padding(9)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color.black.opacity(0.35))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(Color.white.opacity(0.08), lineWidth: 0.5)
        )
    }

    private func codeView(_ file: LantasFile, limit: Int) -> some View {
        let shown = Array(file.lines.prefix(limit))
        return VStack(alignment: .leading, spacing: 0) {
            if shown.isEmpty {
                Text("Binary or unchanged contents")
                    .font(.system(size: 9.5))
                    .foregroundStyle(Color.white.opacity(0.4))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            } else {
                ForEach(Array(shown.enumerated()), id: \.offset) { entry in
                    diffRow(entry.element)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(.top, 3)
    }

    private func diffRow(_ line: LantasDiffLine) -> some View {
        let tone: Color
        let sign: String
        switch line.type {
        case "add":
            tone = Color.addGreen
            sign = "+"
        case "del":
            tone = Color.delRed
            sign = "−"
        default:
            tone = Color.white.opacity(0.55)
            sign = " "
        }
        return HStack(spacing: 0) {
            Text("\(line.no)")
                .font(.system(size: 9, design: .monospaced))
                .foregroundStyle(Color.white.opacity(0.28))
                .frame(width: 18, alignment: .trailing)
            Text(sign)
                .font(.system(size: 9, weight: .bold, design: .monospaced))
                .foregroundStyle(tone.opacity(line.type == "ctx" ? 0.6 : 0.95))
                .frame(width: 12, alignment: .center)
            Text(line.text.isEmpty ? " " : line.text)
                .font(.system(size: 9, design: .monospaced))
                .foregroundStyle(line.type == "ctx" ? Color.white.opacity(0.62) : tone.opacity(0.92))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .frame(height: 12)
    }

    private func fileTabs(_ files: [LantasFile]) -> some View {
        HStack(spacing: 4) {
            ForEach(Array(files.prefix(3).enumerated()), id: \.offset) { entry in
                Button {
                    fileIndex = entry.offset
                } label: {
                    Text(entry.element.name)
                        .font(.system(size: 8.5, weight: .medium))
                        .foregroundStyle(
                            entry.offset == min(fileIndex, files.count - 1)
                                ? Color.white
                                : Color.white.opacity(0.45)
                        )
                        .lineLimit(1)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(
                            RoundedRectangle(cornerRadius: 4, style: .continuous)
                                .fill(
                                    Color.white.opacity(
                                        entry.offset == min(fileIndex, files.count - 1) ? 0.12 : 0
                                    )
                                )
                        )
                }
                .buttonStyle(.plain)
            }
            Spacer(minLength: 0)
        }
        .padding(.top, 3)
    }

    // MARK: - Agents and empty state

    private var agentChips: some View {
        HStack(spacing: 4) {
            ForEach(agents) { agent in
                Button {
                    selectedAgentId = agent.id
                    fileIndex = 0
                } label: {
                    HStack(spacing: 3) {
                        Circle()
                            .fill(agent.running ? Color.green : Color.white.opacity(0.4))
                            .frame(width: 5, height: 5)
                        Text(agent.title.isEmpty ? agentName(agent) : agent.title)
                            .font(.system(size: 9, weight: .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(
                        agent.id == selected?.id ? Color.white : Color.white.opacity(0.5)
                    )
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(
                        Capsule().fill(
                            Color.white.opacity(agent.id == selected?.id ? 0.14 : 0.05)
                        )
                    )
                }
                .buttonStyle(.plain)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var emptyState: some View {
        HStack(spacing: 10) {
            LantasMascotView(palette: palette, characters: characters, mood: "idle", size: 52)
            VStack(alignment: .leading, spacing: 2) {
                Text("No agent running")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Color.white)
                Text("Start a task in Lantas and its steps and file changes show here.")
                    .font(.system(size: 10))
                    .foregroundStyle(Color.white.opacity(0.5))
                    .lineLimit(1)
                Button {
                    openLantas()
                } label: {
                    Text("Open Lantas")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Color.black)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Color.white.opacity(0.92)))
                }
                .buttonStyle(.plain)
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color.white.opacity(0.05))
        )
    }

    // MARK: - Helpers

    private func openLantas() {
        LantasBridge.openLantasApp()
    }

    private func agentNumber(_ agent: LantasAgent) -> Int {
        (agents.firstIndex(where: { $0.id == agent.id }) ?? 0) + 1
    }

    private func agentName(_ agent: LantasAgent) -> String {
        if let label = agent.label, !label.isEmpty { return label }
        switch agent.agent.lowercased() {
        case "claude": return "Claude Code"
        case "codex": return "Codex"
        case "opencode": return "OpenCode"
        case "gemini": return "Gemini"
        default: return agent.agent.isEmpty ? "Agent" : agent.agent.capitalized
        }
    }

    private func agentSummary(_ agent: LantasAgent) -> String {
        let preview = agent.preview.trimmingCharacters(in: .whitespacesAndNewlines)
        if !preview.isEmpty { return preview }
        if let step = (agent.steps ?? []).last {
            let detail = step.detail ?? step.label
            return detail.isEmpty ? stepTitle(step) : "\(stepTitle(step)) · \(detail)"
        }
        return agent.running ? "Working…" : "Session finished"
    }

    private func stepTitle(_ step: LantasStep) -> String {
        let label = step.label.trimmingCharacters(in: .whitespacesAndNewlines)
        let kind = stepKindName(step.kind)
        if label.isEmpty { return kind }
        if label.lowercased().hasPrefix(kind.lowercased()) { return label }
        return "\(kind) \(label)"
    }

    private func stepKindName(_ kind: String) -> String {
        switch kind {
        case "read": return "Read"
        case "edit": return "Edit"
        case "bash": return "Bash"
        case "search": return "Search"
        case "plan": return "Plan"
        case "web": return "Web"
        case "git": return "Git"
        case "preview": return "Preview"
        default: return "Tool"
        }
    }

    private func stepIcon(_ kind: String) -> String {
        switch kind {
        case "read": return "eye"
        case "edit": return "pencil"
        case "bash": return "terminal"
        case "search": return "magnifyingglass"
        case "plan": return "map"
        case "web": return "globe"
        case "git": return "arrow.triangle.branch"
        case "preview": return "eye"
        default: return "wrench.and.screwdriver"
        }
    }

    private func fileExtension(_ name: String) -> String {
        let ext = (name as NSString).pathExtension
        return ext.isEmpty ? "FILE" : ext.uppercased()
    }
}

private extension Color {
    static let addGreen = Color(red: 0.48, green: 0.9, blue: 0.58)
    static let delRed = Color(red: 0.98, green: 0.48, blue: 0.48)
}

//
//  TabSelectionView.swift
//  boringNotch
//
//  Created by Hugo Persson on 2024-08-25.
//

import Foundation
import SwiftUI

struct TabModel: Identifiable {
    let id = UUID()
    let label: String
    let icon: String
    let view: NotchViews
}

let tabs = [
    TabModel(label: "Home", icon: "house.fill", view: .home),
    TabModel(label: "Lantas", icon: "sparkles", view: .coucou),
    TabModel(label: "Clipboard", icon: "doc.on.clipboard", view: .clipboard),
    TabModel(label: "Shelf", icon: "tray.fill", view: .shelf)
]

struct TabSelectionView: View {
    @ObservedObject var coordinator = BoringViewCoordinator.shared

    var body: some View {
        HStack(spacing: 2) {
            ForEach(tabs) { tab in
                let selected = coordinator.currentView == tab.view
                Button {
                    if coordinator.currentView == tab.view {
                        // Clicking the active Lantas (AI) tab collapses the open
                        // notch into the orb bar below it.
                        if tab.view == .coucou {
                            coordinator.lantasAIBar = true
                            NotificationCenter.default.post(
                                name: .lantasNotchCollapseRequested, object: nil
                            )
                        }
                        return
                    }
                    // Another tab is not the AI panel, so the orb bar does not
                    // stay under the closed notch for it.
                    coordinator.lantasAIBar = false
                    coordinator.currentView = tab.view
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: tab.icon)
                            .font(.system(size: 10, weight: .semibold))
                        if selected {
                            Text(tab.label)
                                .font(.system(size: 11, weight: .semibold))
                                .lineLimit(1)
                        }
                    }
                    .foregroundStyle(selected ? Color.white : Color.white.opacity(0.42))
                    .padding(.horizontal, selected ? 10 : 8)
                    .frame(height: 24)
                    .background(
                        Capsule()
                            .fill(selected ? Color.white.opacity(0.11) : Color.clear)
                    )
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .help(tab.label)
            }
        }
        .padding(2)
        .background(Capsule().fill(Color.white.opacity(0.035)))
        .animation(.easeOut(duration: 0.14), value: coordinator.currentView)
    }
}

#Preview {
    BoringHeader().environmentObject(BoringViewModel())
}

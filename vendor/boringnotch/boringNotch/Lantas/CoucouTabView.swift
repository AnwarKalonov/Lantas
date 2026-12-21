//
//  CoucouTabView.swift
//  The one Lantas notch view: simple and live, like OpenClicky's notch.
//
//  No tabs, no cards and no menus. Hold Control+Option (or Control+Space), or
//  say "Hey Lantas": the notch listens, shows the steps Lantas runs with a
//  searching animation while it works, and shows the reply. At idle it stays
//  quiet with one small hint.
//

import SwiftUI

struct CoucouTabView: View {
    var body: some View {
        LantasLiveNotchView()
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

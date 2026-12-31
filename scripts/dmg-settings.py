# Layout for the macOS disk image: Lantas on the left, Applications on the
# right, the same 660 × 420 background the website shows.
#
# Tauri's own DMG writer depends on Finder scripting, which silently gives up
# on CI runners and leaves a plain window. dmgbuild writes the icon layout into
# the image directly, so the drag-to-Applications window always appears.
import os

ROOT = os.getcwd()

volume_name = "Lantas"
format = "UDZO"
filesystem = "HFS+"

files = [os.path.join(ROOT, "src-tauri/target/release/bundle/macos/Lantas.app")]
symlinks = {"Applications": "/Applications"}
background = os.path.join(ROOT, "src-tauri/dmg/background.png")

show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
default_view = "icon-view"
icon_size = 128
window_rect = ((240, 180), (660, 420))
icon_locations = {
    "Lantas.app": (185, 204),
    "Applications": (475, 204),
}

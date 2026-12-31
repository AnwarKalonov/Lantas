# Lantas Notch (vendored source)

This folder holds the macOS notch helper that ships inside Lantas. It is a
modified copy of [Boring Notch](https://github.com/TheBoredTeam/boring.notch)
by TheBoredTeam, used under the GNU General Public License v3.0. See `LICENSE`
and `THIRD_PARTY_LICENSES` in this folder.

Lantas Notch keeps the original notch, music, shelf and menu-bar features and
adds the Lantas tab (AI chat and computer control), the clipboard tab, the
Lantas widgets and the Lantas logo. The product name, bundle identifier, icons
and welcome screen are Lantas's. See `VENDOR.md` for the full list of changes.

The Xcode project and scheme are still named `boringNotch` because Lantas's
build scripts and the upstream Xcode project use those names. They are build
names only and never appear in the app.

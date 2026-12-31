# Now-playing adapter

macOS 15.4 stopped giving ordinary apps the MediaRemote read API. At build time
`scripts/prepare-mediaremote.sh` builds
[ungive/mediaremote-adapter](https://github.com/ungive/mediaremote-adapter)
v0.9.1 and copies it here:

- `mediaremote-adapter.pl`
- `MediaRemoteAdapter.framework`

The framework is loaded by Apple's `/usr/bin/perl`; it is never linked into
Lantas. The adapter is BSD-3-Clause. Its license is in `LICENSE`.

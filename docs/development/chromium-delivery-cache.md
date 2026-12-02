# Chromium delivery compiler cache

The Android and macOS release builders can reuse Clang C/C++ compilation results
on the same runner. Each Android run still creates a fresh producer directory.
Ninja links the current inputs and the delivery workflow verifies and signs its
own output.

## Provision a release runner

Install ccache 4.8 or later and copy `scripts/release/aegis-delivery-ccache` from the
reviewed release checkout to the path for that host. Make it executable.
The builder checks the installed launcher's contents against its checkout.

| Host | Installed launcher | ccache |
| --- | --- | --- |
| Apple Silicon macOS | `/opt/homebrew/bin/aegis-delivery-ccache` | `/opt/homebrew/bin/ccache` |
| Linux | `/usr/local/bin/aegis-delivery-ccache` | `/usr/bin/ccache` |

Create a cache directory owned by the release account with mode 0700. Use a
different directory on each OS, outside the run's output. On Linux use a
native filesystem. Put the following in the runner account's
`~/.config/aegis-browser/ccache.conf`, replacing the example path.

```ini
cache_dir = /absolute/path/to/private/release-cache
max_size = 2Gi
compiler_check = content
remote_storage =
```

Only manual upstream deliveries on protected main enable the launcher. Other
processes running under the same OS account have the same filesystem access;
use a dedicated account for runners that execute untrusted code. With less
than 30 GiB available on a mounted `/Volumes/CI` at build setup, the builder
requests read-only cache access. For a Linux VM, identify its active data disk image on the host. If that file is already visible through virtiofs, put its absolute guest-visible path on one line in `~/.config/aegis-browser/ccache-host-backing-file`. The builder checks free space on the filesystem of that file. Leave the mapping absent when the backing file is outside existing shares. An absent mapping or unavailable capacity reading selects read-only mode. Earlier ccache versions compile directly. The delivery namespace isolates objects written under earlier cache settings. ccache evicts older entries toward its size
target. Measure actual hits after subsequent builds with
`CCACHE_CONFIGPATH="$HOME/.config/aegis-browser/ccache.conf" ccache -s`.
To disable the cache for future builds, move the configuration out of this
path between runs.

## Reclaim space on a shared runner

Match retry directories to the workflow run and attempt. Once a run is terminal
and its runner is idle, retain the producer marker, failure logs and evidence
needed for diagnosis before retiring obsolete intermediates. A queued retry may
still need its directory. The Android workflow retires a successful producer
after it records the sealed artifact. Keep current Chromium and depot_tools
trees, the active producer and macOS incremental output in place.

For a sparse VM disk, measure free space in the guest and on its backing
volume separately. Deleting guest files makes those blocks reusable in the
guest. The host gains capacity when the storage stack releases the blocks.
Open, unlinked VM images need owner review before shutdown if their contents
must be recovered.

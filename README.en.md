# NSS ECM Control (luci-app-nssecm)

A JS LuCI front end for Qualcomm's NSS ECM hardware acceleration engine.

- Chinese name: **NSS 硬件加速** (shown under the "Network" menu)
- English name: **NSS ECM Control**

![NSS ECM Control page](screenshot.png)

## Installation

OpenWrt 24.10:

```sh
opkg install luci-app-nssecm_*.ipk
# install the translation package as well for a Chinese UI
opkg install luci-i18n-nssecm-zh-cn_*.ipk
```

OpenWrt 25.12:

```sh
apk add --allow-untrusted luci-app-nssecm-*.apk
# install the translation package as well for a Chinese UI
apk add --allow-untrusted luci-i18n-nssecm-zh-cn-*.apk
```

After installation the package's post-install hook reloads `rpcd` and clears the
LuCI menu cache, so the new read-only RPCs, ACL and status overview section take
effect without manually restarting services.

## Build from source

In an OpenWrt buildroot (or SDK):

```sh
cd openwrt
./scripts/feeds update -a
./scripts/feeds install -a
git clone https://github.com/Arthur97172/luci-app-nssecm.git package/luci-app-nssecm
make menuconfig   # LuCI → Applications → luci-app-nssecm
make package/luci-app-nssecm/compile V=s
```

This produces two packages: `luci-app-nssecm` and `luci-i18n-nssecm-zh-cn`.

## Uninstallation

```sh
opkg remove luci-app-nssecm     # OpenWrt 24.10
apk del luci-app-nssecm         # OpenWrt 25.12
```

Uninstalling leaves `/etc/config/ecm` untouched, so the saved settings stay in
place. About two seconds later `rpcd` is restarted; LuCI login sessions live in
rpcd's memory, so every session is invalidated and the browser's next request
lands on the login page -- i.e. it is logged out automatically.

## Features

It reads and writes the UCI config `ecm` (`/etc/config/ecm`); after a
configuration commit, the ucitrack config-change trigger restarts
`/etc/init.d/qca-nss-ecm`. The form holds:

| Option | Type | Meaning |
|---|---|---|
| `acceleration_engine` | list | Engine mode: Auto / NSS / SFE / PPE / NSS+SFE / PPE+SFE (filtered to the engines detected on the device) |
| `max_con` | integer | Max TCP connections, range 1–655350, default 65535 |
| `bridge_acc` | flag | UDP bridge hardware redirect offload, default on |
| `sfp1_mode` | list | SFP1 port speed: Auto / 1G / 2.5G / 5G / 10G |
| `sfp2_mode` | list | SFP2 port speed: same |

Five further options (`wifi_plugin`, `ipv6_acc`, `ovs_acc`, `ovpn_acc`,
`mwan_acc`) are present but commented out — see
`htdocs/luci-static/resources/view/nssecm.js`.

`/etc/config/ecm` and `/etc/init.d/qca-nss-ecm` are provided by Qualcomm's
`kmod-qca-nss-ecm-premium` / `kmod-qca-nss-ecm-wifi-plugin` packages and are
**not part of this LuCI app**. The app's own package name and menu entry use
`nssecm`; the config and service names are kept so the page works as-is on a
real device.

The menu entry carries `depends.uci.ecm`, so it only appears on a device that
has the acceleration engine installed and therefore has `/etc/config/ecm`.

### Runtime status

A status card at the top of the page refreshes in the background every 5 seconds. It is fed by
the package's ucode RPC backend (`root/usr/share/rpcd/ucode/luci.nssecm`),
which reads the kernel interfaces, so the page shows whether the configuration
is actually in effect rather than only what was configured:

- **NSS ECM service**: whether `/etc/init.d/qca-nss-ecm` is installed and the
  ECM kernel modules are loaded;
- **Kernel modules**: the loaded `ecm*` modules;
- **Offloaded connections**: `/sys/kernel/debug/ecm/ecm_db/connection_count`
  (falling back to `/proc/sys/net/ecm/ecm_db/connection_count` when debugfs is
  unavailable), broken down by protocol (TCP / UDP / other); a non-zero value
  means the ECM database currently holds offloaded connection entries — it does
  not by itself prove ongoing traffic or healthy acceleration;
- **NSS host traffic** (NSS devices only): cumulative byte counters from
  `/sys/kernel/debug/qca-nss-drv/stats/n2h`, with RX / TX rates computed from
  the difference between two samples; the row is hidden on SFE / PPE devices,
  which do not have `qca-nss-drv`;
- **Diagnostics**: maps backend issue codes (`init-missing`, `ecm-not-running`,
  `ecm-db-unavailable`, `connections-unavailable`) to readable messages and
  reports "No issues detected" when healthy. The **Show Details** button only
  appears when an issue is present or the status request fails. Clicking it
  lazily calls the read-only `details` RPC, showing bounded raw n2h stats (up
  to 16 KiB) and ECM database counters; once issues clear, the button hides and
  any open details panel collapses.

Every probe is independent: without the driver, with debugfs unmounted or with
the service missing, the row reports "unavailable / not loaded / not running"
instead of inventing a state. The NSS host traffic row is hidden when engine
detection reports no NSS engine; if engine detection itself fails, the row is
kept and shows "unavailable". After "Save & Apply" commits the configuration,
the ucitrack config-change trigger registered by this package calls
`/etc/init.d/qca-nss-ecm reload`; the page itself does not invoke the init
script, avoiding a concurrent trigger that would unload and load ECM twice.
LuCI reloads the page once the apply completes, and the status card updates
with the reloaded page and the 5-second poll. The ACL grants this backend the
three read-only methods `status`, `engines` and `details`.

The package also adds a read-only status overview include
(`htdocs/luci-static/resources/view/status/include/nssecm.js`), which shows an
"NSS ECM Control" section on LuCI's Status → Overview page with a link to the
app, ECM kernel modules, offloaded connections, a diagnostics row when issues
exist, and cumulative NSS host traffic when those stats are available. Its
filename has no numeric prefix, so it appears after all built-in numbered
sections.

The status card uses the same label-and-value table layout as TurboACC, with a
status dot for the service state and no refresh hint in the footer. Its styles
live in `htdocs/luci-static/resources/view/nssecm/nssecm.css`, use the active
LuCI theme's colour variables, follow light / dark mode automatically without a
manual toggle, and support `luci-theme-bootstrap` (the OpenWrt 24.10 / 25.12
default) and `luci-theme-argon` 3.x. On narrow screens (600px and below) the
card collapses to a status summary that can be tapped open, forms and page
action buttons become single-column, dialogs turn into bottom sheets, and
`viewport-fit=cover` with `env(safe-area-inset-*)` keeps content clear of
notches and home indicators.

### Engine option gating

The "Acceleration Engine" dropdown only lists engines the device actually has.
The backend scans only the installed kernel modules
(`/lib/modules/<release>/modules.dep`, `modules.builtin` and the module
directory) to decide whether NSS (`qca_nss_drv`), SFE (`fast_classifier` /
`shortcut_fe` / `qca_nss_sfe`) and PPE (`qca_nss_ppe`, a platform NPU driver)
are present. `modules.builtin` covers drivers compiled into the kernel, which
never show up as `.ko` files or in `modules.dep`. Runtime state such as
`/proc/modules`, `/sys/module` or the ECM debugfs is deliberately ignored
because it changes with the active engine mode and used to make options
vanish after switching engines and restarting the service.

- `Auto` is always kept; the init script uses it to pick an engine itself;
- `NSS` / `SFE` / `PPE` appear only when the corresponding engine is detected;
- `NSS+SFE` requires both halves, and so does `PPE+SFE`;
- a configured value that is not detected stays in the list, marked
  "(unsupported on this device)" -- otherwise the form would show the first
  option instead and saving would silently rewrite the configuration;
- when nothing is detected at all (driver built into the kernel, unknown vendor
  module layout), every value is offered: a detection gap must not lock the
  user out.

## Layout

```
luci-app-nssecm/
├── .github/workflows/build.yml                  GitHub Actions build
├── .gitignore                                   ignore rules for editor, Python and ucode outputs
├── htdocs/luci-static/resources/view/
│   ├── nssecm.js                                the form and runtime status view (JS)
│   ├── nssecm/nssecm.css                        status card and mobile layout styles
│   └── status/include/nssecm.js                 read-only status overview section
├── po/
│   ├── templates/nssecm.pot                     translation template
│   └── zh_Hans/nssecm.po                        Simplified Chinese
├── root/
│   ├── etc/uci-defaults/luci-nssecm             first boot: restart ucitrack, drop menu cache
│   └── usr/share/
│       ├── luci/menu.d/luci-app-nssecm.json     menu entry
│       ├── rpcd/
│       │   ├── acl.d/luci-app-nssecm.json       ACL
│       │   └── ucode/luci.nssecm                ucode RPC backend: runtime status, diagnostics details and engine detection
│       └── ucitrack/luci-app-nssecm.json        config-change trigger restarting qca-nss-ecm
├── tests/
│   ├── backend.test.js                          ucode backend static assertions
│   ├── lib.js                                   test assertions and helpers
│   ├── overview.test.js                         status overview include tests
│   ├── package.test.js                          package definition, postinst/postrm and ACL tests
│   ├── run.js                                   test entry point
│   └── view.test.js                             main view and frontend behaviour tests
├── tools/
│   ├── build.sh                                 build with the local SDK, list artifacts
│   └── lmo.py                                   decode an .lmo / check it against a .po
├── LICENSE
├── Makefile                                     package definition
├── README.en.md
├── README.md
└── screenshot.png
```

## Translations

Simplified Chinese has 45 entries, covering the form title, the section and
option labels, the dropdown values, the runtime status fields, diagnostics and
details button, the status overview section, the engine gating note and marker,
and the messages the view emits. The menu entry and status overview section
title reuse the form title string, so they are translated from the same entry.

## License

GPL-3.0-only, see [LICENSE](LICENSE).

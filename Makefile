#
# Copyright (C) 2026 Arthur97172 <arthur97172@outlook.com>
#
# This is free software, licensed under the GNU General Public License v3.0
# (SPDX: GPL-3.0-only).
#
# NSS ECM Control -- a JS LuCI front end for Qualcomm's NSS ECM acceleration
# engine.
#

include $(TOPDIR)/rules.mk

LUCI_NAME:=luci-app-nssecm
PKG_VERSION:=1.2.9
# 版本约定：每次发布递增 PKG_VERSION 末位，PKG_RELEASE 固定为 1；
# 末位到 9 后进位（1.2.9 -> 1.3.0），不出现 r2、r3 之类的 release 版本。
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-only
PKG_LICENSE_FILES:=LICENSE

# LUCI_MAINTAINER, not PKG_MAINTAINER: luci.mk's Package/$(PKG_NAME) sets
# MAINTAINER:=$(LUCI_MAINTAINER) after Package/Default has set it from
# PKG_MAINTAINER, so LUCI_MAINTAINER is the one that reaches the package.
LUCI_MAINTAINER:=Arthur97172 <Arthur97172@users.noreply.github.com>

# Shown as the package's Title. The menu entry the user actually sees is the
# "title" in root/usr/share/luci/menu.d/luci-app-nssecm.json.
#
# All three must stay byte-identical: the menu.d title is translated *only* by
# coinciding with the string the view passes to _() (htdocs/.../nssecm.js),
# because LuCI's i18n scanner collects _() calls from JS/Lua sources and never
# reads menu.d JSON. Themes then render it as _(child.title) -- menu-bootstrap.js
# line 72, and the same in every other theme -- so the catalog entry is what the
# user sees. The zh_Hans catalog renders this string as "NSS 硬件加速".
LUCI_TITLE:=NSS ECM Control

LUCI_DESCRIPTION:=LuCI front end for Qualcomm's NSS ECM (acceleration engine). \
	Configures the acceleration engine mode (NSS / SFE / PPE and the hybrids), \
	the maximum TCP connection count, the UDP bridge hardware redirect offload \
	and the SFP1/SFP2 port speed, then restarts the qca-nss-ecm service. A small \
	ucode RPC backend also reports runtime status: loaded ECM/NSS modules, \
	offloaded connection counts and, when NSS is detected, NSS host traffic, \
	and hides acceleration engine choices the device cannot run.

# +luci-base is the only dependency: every module the view resolves (view, form,
# uci, poll, rpc, ui) comes from luci-base's htdocs, and the menu/ACL JSON live
# under root/.
#
# Deliberately NOT depended on: the kmod-qca-nss-ecm-* packages and the
# /etc/init.d/qca-nss-ecm service. They own /etc/config/ecm, and the menu entry
# is hidden until that config exists (depends.uci.ecm in the menu.d file), so on
# a device without the engine the page simply does not appear rather than
# offering switches that do nothing.
LUCI_DEPENDS:=+luci-base

# Simplified Chinese ships as its own luci-i18n-nssecm-zh-cn package. luci.mk
# builds one translation package per directory under ./po, but only for names
# its built-in LUCI_LANG.* table knows, so the directory is po/zh_Hans and
# luci.mk turns it into luci-i18n-nssecm-zh-cn, compiling po/zh_Hans/*.po with
# po2lmo into usr/lib/lua/luci/i18n/nssecm.zh-cn.lmo and registering 简体中文 in
# luci.languages. English needs no file: _() returns the msgid unchanged when
# nothing matches.
#
# Pinned so every package in a release tells the same version; luci.mk assigns
# PKG_PO_VERSION with ?=, so this definition is respected.
PKG_PO_VERSION:=$(PKG_VERSION)-r$(PKG_RELEASE)

# Post-install hook. Reload rpcd once so the new ucode backend and ACL are
# picked up without a manual service restart, and drop the LuCI caches so the
# menu and status overview include appear on the next page load. The script
# does nothing when installing into an image or extroot, where nothing is
# running yet.
#
# /etc/config/ecm belongs to the Qualcomm kmod and is never created or edited
# here. rpcd reload is safe during an opkg/apk install; unlike a full restart
# it does not invalidate the active LuCI session.
define Package/luci-app-nssecm/postinst
#!/bin/sh
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[ -n "$${IPKG_INSTROOT}" ] && exit 0
[ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd reload >/dev/null 2>&1
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
exit 0
endef

# Post-deinstall hook. Two jobs:
#
# 1. Restart ucitrack, which re-reads /usr/share/ucitrack/ and drops the
#    config.change trigger it had registered from this package's JSON file
#    (the file itself is already gone by now).
#
# 2. Log the web UI out. LuCI sessions live in rpcd's memory (the session ubus
#    object), not on disk, so restarting rpcd is what invalidates them: the
#    browser's stored session id stops resolving and its next request lands on
#    the login page.
#
# /etc/config/ecm is deliberately left alone: it belongs to the Qualcomm kmod
# and its settings survive the app being removed.
#
# apk runs this script synchronously for the package-manager RPC call that
# started the removal, and that call is served by rpcd. Restarting rpcd right
# here would kill the process running the uninstall, so the restart is
# detached with setsid and delayed until the package manager has returned.
#
# This must stay above the luci.mk include: luci.mk calls BuildPackage while
# being included, and BuildPackage reads the Package/<name>/postrm variable at
# that moment.
define Package/luci-app-nssecm/postrm
#!/bin/sh
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
# opkg runs the OLD package's postrm with arg "upgrade" during a version
# upgrade and "remove" on a real removal; apk never runs post-deinstall on
# upgrade (it uses post-upgrade instead), so this guard is right for both.
case "$$1" in *upgrade*) exit 0 ;; esac
# Installing into another root (image build, extroot) must not touch the
# running system.
[ -n "$${IPKG_INSTROOT}" ] && exit 0
[ -x /etc/init.d/ucitrack ] && /etc/init.d/ucitrack restart >/dev/null 2>&1
if command -v setsid >/dev/null 2>&1; then
	setsid /bin/sh -c 'sleep 2; /etc/init.d/rpcd restart' </dev/null >/dev/null 2>&1 &
else
	( sleep 2; /etc/init.d/rpcd restart ) </dev/null >/dev/null 2>&1 &
fi
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
#
# The line above is load bearing: OpenWrt's package scanner finds package
# directories by grepping their Makefile for the literal text "call
# BuildPackage" (include/scan.mk). Without it the package is silently skipped
# and "make package/luci-app-nssecm/compile" fails with "No rule to make
# target". The macro itself is not invoked here -- luci.mk already calls
# BuildPackage for every entry in LUCI_BUILD_PACKAGES.

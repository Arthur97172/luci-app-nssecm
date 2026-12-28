# NSS ECM Control (luci-app-nssecm)

Qualcomm NSS ECM 硬件加速引擎的 LuCI 前端，用 JS 编写。

- 中文名：**NSS 硬件加速**（菜单里显示在「网络」下）
- 英文名：**NSS ECM Control**

![NSS 硬件加速界面](screenshot.png)

## 安装

OpenWrt 24.10：

```sh
opkg install luci-app-nssecm_*.ipk
# 中文界面需额外安装翻译包
opkg install luci-i18n-nssecm-zh-cn_*.ipk
```

OpenWrt 25.12：

```sh
apk add --allow-untrusted luci-app-nssecm-*.apk
# 中文界面需额外安装翻译包
apk add --allow-untrusted luci-i18n-nssecm-zh-cn-*.apk
```

安装完成后包脚本会自动重载 `rpcd` 并清理 LuCI 菜单缓存，使新的只读 RPC、ACL 与
状态概览分区无需手动重启服务即可生效。

## 从源码编译

在 OpenWrt 构建树（或 SDK）中：

```sh
cd openwrt
./scripts/feeds update -a
./scripts/feeds install -a
git clone https://github.com/Arthur97172/luci-app-nssecm.git package/luci-app-nssecm
make menuconfig   # LuCI → Applications → luci-app-nssecm
make package/luci-app-nssecm/compile V=s
```

产出两个包：`luci-app-nssecm` 与 `luci-i18n-nssecm-zh-cn`。

## 卸载

```sh
opkg remove luci-app-nssecm     # OpenWrt 24.10
apk del luci-app-nssecm         # OpenWrt 25.12
```

卸载不会删除 `/etc/config/ecm`，该文件及其中的设置会原样保留。卸载约 2 秒后会重启
`rpcd`；LuCI 的登录会话保存在 rpcd 内存里，重启后会话全部失效，浏览器下一次请求
就会回到登录页（即自动注销）。

## 功能特性

读写 UCI 配置 `ecm`（`/etc/config/ecm`），配置提交后由 ucitrack 的配置变更触发器
重启 `/etc/init.d/qca-nss-ecm`。表单包含：

| 选项 | 类型 | 说明 |
|---|---|---|
| `acceleration_engine` | 列表 | 加速引擎模式：Auto / NSS / SFE / PPE / NSS+SFE / PPE+SFE（按本机探测结果过滤） |
| `max_con` | 整数 | 最大 TCP 连接数，范围 1–655350，默认 65535 |
| `bridge_acc` | 开关 | UDP 桥接硬件重定向卸载，默认开 |
| `sfp1_mode` | 列表 | SFP1 端口速率：Auto / 1G / 2.5G / 5G / 10G |
| `sfp2_mode` | 列表 | SFP2 端口速率：同上 |

另有 `wifi_plugin`、`ipv6_acc`、`ovs_acc`、`ovpn_acc`、`mwan_acc` 五个选项保留为注释
（见 `htdocs/luci-static/resources/view/nssecm.js`）。

`/etc/config/ecm` 和 `/etc/init.d/qca-nss-ecm` 由 Qualcomm 的
`kmod-qca-nss-ecm-premium` / `kmod-qca-nss-ecm-wifi-plugin` 包提供，**不属于这个
LuCI 应用**。本应用自身的包名与菜单项用的是 `nssecm`；底层配置与服务名保持原样，
装到真机上即可直接工作。

菜单项带 `depends.uci.ecm`，所以只有装了加速引擎、`/etc/config/ecm` 存在的设备才会
显示这个入口。

### 运行状态

页面顶部有一张运行状态卡片，每 5 秒在后台自动刷新。它由本包的 ucode RPC 后端
（`root/usr/share/rpcd/ucode/luci.nssecm`）读取内核接口，回答的是「配置有没有真正
生效」，而不只是「配置成了什么」：

- **NSS ECM 服务**：`/etc/init.d/qca-nss-ecm` 是否安装、ECM 内核模块是否已加载；
- **内核模块**：列出已加载的 `ecm*` 模块；
- **硬件加速连接数**：读 `/sys/kernel/debug/ecm/ecm_db/connection_count`（debugfs
  不可用时回退到 `/proc/sys/net/ecm/ecm_db/connection_count`），并按协议拆分
  （TCP / UDP / 其它）；非 0 表示 ECM 数据库中当前存在已卸载的连接条目，只反映
  已建立的卸载连接，不代表此刻仍有持续流量或加速一定健康；
- **NSS 与主机间流量**：仅在检测到 NSS 引擎时显示（`qca-nss-drv` 提供），读
  `/sys/kernel/debug/qca-nss-drv/stats/n2h` 的累计字节数，用两次采样的差值计算
  RX / TX 速率；SFE / PPE 设备没有该驱动，这一行会隐藏；
- **诊断**：将后端返回的异常代码（`init-missing`、`ecm-not-running`、
  `ecm-db-unavailable`、`connections-unavailable`）显示为可读提示；一切正常时显示
  「未发现异常」。出现异常或状态请求失败时才会显示「显示详情」按钮，点击后按需调用
  只读 `details` RPC，展示限长（最多 16 KiB）的原始 n2h 统计与 ECM 数据库计数；
  异常恢复后按钮自动隐藏并收起已展开的详情面板。

后端对每一项都单独探测：没有相应驱动、debugfs 未挂载或服务未安装时，对应项显示
「不可用 / 未加载 / 未运行」，不会臆造状态；NSS 与主机间流量行在探测到本机没有
NSS 引擎时直接隐藏，引擎探测失败时仍保留并显示「不可用」。「保存并应用」提交配置
后，由本包注册的 ucitrack 配置变更触发器调用 `/etc/init.d/qca-nss-ecm reload` 重启
ECM；页面本身不再手动调用 init 脚本，避免与触发器并发导致 ECM 被连续卸载、加载
两次。LuCI 在应用完成后重新加载页面，状态卡片随新页面和 5 秒轮询更新。ACL 只授予
该后端 `status`、`engines`、`details` 三个只读方法。

本包还通过只读状态概览 include（`htdocs/luci-static/resources/view/status/include/nssecm.js`）
在 LuCI「状态 → 概览」页添加「NSS ECM Control」分区：显示跳转到本页面的服务状态、
ECM 内核模块、已卸载连接数，有异常时追加诊断提示行，检测到 NSS 统计时显示累计主机
流量。文件名不带数字前缀，因此在状态概览页排在所有内置数字分区之后。

状态卡片采用与 TurboACC 相同的「标签 + 状态值」表格布局，服务状态带状态圆点，底部
不再显示刷新提示。样式集中在 `htdocs/luci-static/resources/view/nssecm/nssecm.css`，
直接使用当前 LuCI 主题的颜色变量，自动跟随亮色 / 暗色模式（无需手动切换），并适配
`luci-theme-bootstrap`（OpenWrt 24.10 / 25.12 默认主题）与 `luci-theme-argon` 3.x。
窄屏（≤600px）下状态卡片折叠为状态摘要，可点击展开 / 收起；表单与页面操作按钮改为
单列，对话框改为贴底的底部抽屉，并通过 `viewport-fit=cover` 与
`env(safe-area-inset-*)` 适配刘海屏安全区域。

### 引擎选项门控

「加速引擎选择」下拉菜单只列出本机实际具备的引擎。后端只扫描已安装的内核模块
（`/lib/modules/<release>/modules.dep`、`modules.builtin` 与模块目录），判断本机
有没有 NSS（`qca_nss_drv`）、SFE（`fast_classifier` / `shortcut_fe` /
`qca_nss_sfe`）和 PPE（`qca_nss_ppe`、平台 NPU 驱动）。`modules.builtin`
覆盖编进内核的驱动——它们不会出现在模块目录或 `modules.dep` 里。探测不看
`/proc/modules`、`/sys/module` 或 ECM debugfs 这类随当前运行模式变化的运行时
状态，因此切换引擎并重启服务后选项不会消失。

- `Auto` 始终保留，init 脚本会据此自选引擎；
- `NSS` / `SFE` / `PPE` 只在探测到对应引擎时出现；
- `NSS+SFE` 需要两者都在，`PPE+SFE` 同理；
- 当前配置值即使未被探测到也保留，并标注「（本机不支持）」，否则表单会显示成第一个
  选项，用户一保存就把配置悄悄改写了；
- 一个引擎都没探测到（驱动编进内核、厂商模块布局不认识等）时退回显示全部选项——
  检测盲区宁可不隐藏，也不能把用户锁死。

## 文件结构

```
luci-app-nssecm/
├── .github/workflows/build.yml                  GitHub Actions 构建
├── .gitignore                                   编辑器、Python 与 ucode 临时文件忽略规则
├── htdocs/luci-static/resources/view/
│   ├── nssecm.js                                表单与运行状态视图（JS）
│   ├── nssecm/nssecm.css                        运行状态卡片与移动端样式
│   └── status/include/nssecm.js                 状态概览页只读分区
├── po/
│   ├── templates/nssecm.pot                     翻译模板
│   └── zh_Hans/nssecm.po                        简体中文
├── root/
│   ├── etc/uci-defaults/luci-nssecm             首次启动：重启 ucitrack、清菜单缓存
│   └── usr/share/
│       ├── luci/menu.d/luci-app-nssecm.json     菜单项
│       ├── rpcd/
│       │   ├── acl.d/luci-app-nssecm.json       ACL
│       │   └── ucode/luci.nssecm                运行状态、诊断详情与引擎探测的 ucode RPC 后端
│       └── ucitrack/luci-app-nssecm.json        配置变更时重启 qca-nss-ecm
├── tests/
│   ├── backend.test.js                          ucode 后端静态断言
│   ├── lib.js                                   测试断言与辅助工具
│   ├── overview.test.js                         状态概览 include 测试
│   ├── package.test.js                          包定义、postinst/postrm 与 ACL 测试
│   ├── run.js                                   测试入口
│   └── view.test.js                             主视图与前端行为测试
├── tools/
│   ├── build.sh                                 用本地 SDK 构建并列出产物
│   └── lmo.py                                   .lmo 解码 / 对照 .po 校验
├── LICENSE
├── Makefile                                     包定义
├── README.en.md
├── README.md
└── screenshot.png
```

## 翻译

简体中文共 45 条，覆盖表单标题、区块与选项标签、下拉项取值、运行状态卡片的字段、
诊断提示与详情按钮、状态概览分区、引擎门控的说明与标注，以及视图发出的提示文案；
菜单入口、状态概览分区标题复用表单标题那条字符串，因此由同一条目翻译。

## 许可

GPL-3.0-only，见 [LICENSE](LICENSE)。

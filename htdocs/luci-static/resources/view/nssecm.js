'use strict';
'require view';
'require form';
'require uci';
'require fs';
'require poll';
'require rpc';
'require ui';

/*
 * NSS ECM Control -- Qualcomm NSS ECM 硬件加速引擎的 JS 版 LuCI 表单。
 *
 * 配置后端刻意保持原样：仍读写 UCI 配置 ecm（/etc/config/ecm），仍在保存后
 * 重启 /etc/init.d/qca-nss-ecm。这两者由 Qualcomm 的 kmod-qca-nss-ecm-* 包提供，
 * 不属于本应用；改名会让页面在真机上失效。
 *
 * 除了配置，页面还在顶部显示运行状态：数据来自 rpcd 后端 luci.nssecm（本包的
 * root/usr/share/rpcd/ucode/luci.nssecm），它读取 /proc/modules 和 debugfs，
 * 因此表单能回答"配置有没有生效"，而不只是"配置成了什么"。
 *
 * 另有五个暂未启用的选项（wifi_plugin / ipv6_acc / ovs_acc / ovpn_acc /
 * mwan_acc）保留为注释；注释里刻意不写 _()，免得被 i18n 扫描器当成有效条目
 * 收进 .pot。
 */

var callStatus = rpc.declare({
	object: 'luci.nssecm',
	method: 'status',
	params: [],
	expect: {}
});

var callEngines = rpc.declare({
	object: 'luci.nssecm',
	method: 'engines',
	params: [],
	expect: {}
});

return view.extend({
	load: function() {
		var self = this;

		/* 引擎探测失败不阻断页面：engines 保持 null，下拉菜单退回全部取值。 */
		return Promise.all([
			uci.load('ecm'),
			callEngines().catch(function() {
				return null;
			})
		]).then(function(res) {
			self.engines = res[1];
		});
	},

	/*
	 * Argon 把 .cbi-section 画成一张没有内边距的卡片，而 .cbi-section-node
	 * 只在子节点 id 以 cbi-config- / cbi-argon- 开头时才补底部内边距；本页
	 * 的节点是 cbi-ecm-*，所以最后一个字段会贴着卡片下边缘。这里补上一条与
	 * 行距一致的留白：优先跟随 Argon 的 --field-gap，其它主题回退到 1rem。
	 *
	 * 写成 <style> 而不是节点上的行内样式，是因为保存后表单会重新渲染子节点。
	 * #cbi-ecm 是 form.Map('ecm') 固定生成的容器 id，作用域仅限本页。
	 */
	setupStyle: function() {
		if (document.getElementById('nssecm-style') != null)
			return;

		document.head.appendChild(E('style', {
			'id': 'nssecm-style',
			'type': 'text/css'
		}, [
			'#cbi-ecm .cbi-section-node { padding-bottom: var(--field-gap, 1rem); }',
			'#cbi-ecm .nssecm-status .cbi-value-field { font-variant-numeric: tabular-nums; }',
			'#cbi-ecm .nssecm-ok { color: var(--success-color, #2e7d32); font-weight: 600; }',
			'#cbi-ecm .nssecm-bad { color: var(--error-color, #c62828); font-weight: 600; }',
			'#cbi-ecm .nssecm-muted { opacity: .65; }'
		]));
	},

	/* 1024 进制的人类可读字节数；累计计数可能到 TiB。 */
	formatBytes: function(n) {
		var units = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
		var i = 0;

		while (n >= 1024 && i < units.length - 1) {
			n /= 1024;
			i++;
		}

		return (i == 0 ? String(n) : n.toFixed(n < 10 ? 2 : 1)) + ' ' + units[i];
	},

	/*
	 * 状态卡片的 DOM 在每次 buildStatus() 里重建，字段节点记在
	 * this.statusFields，供 applyStatus() 更新。卡片本身不放进 UCI 表单，
	 * 因为 form.Map 重新渲染时会清空自己的 DOM。
	 */
	buildStatus: function() {
		function row(label) {
			var value = E('div', { 'class': 'cbi-value-field' });

			return {
				value: value,
				node: E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, label),
					value
				])
			};
		}

		/*
		 * n2h 统计由 qca-nss-drv 提供，只在检测到 NSS 引擎时才有意义。
		 * engines 为 null 表示探测失败，此时保留该行并显示不可用，
		 * 不把未知状态当成没有 NSS。
		 */
		var showTraffic = !(this.engines != null && this.engines.nss === false);

		var state = row(_('NSS ECM Service'));
		var ecm = row(_('ECM Kernel Modules'));
		var conns = row(_('Offloaded Connections'));
		var traffic = showTraffic ? row(_('NSS Host Traffic (n2h)')) : null;

		this.statusFields = {
			state: state.value,
			ecm: ecm.value,
			conns: conns.value,
			traffic: traffic != null ? traffic.value : null
		};

		var rows = [
			state.node,
			ecm.node,
			conns.node
		];

		if (traffic != null)
			rows.push(traffic.node);

		rows.push(E('div', { 'class': 'cbi-value' }, [
			E('div', { 'class': 'cbi-value-field nssecm-muted' },
				_('Refreshed every 5 seconds.'))
		]));

		return E('div', { 'class': 'cbi-section nssecm-status' }, [
			E('h3', {}, _('Runtime Status')),
			E('div', { 'class': 'cbi-section-node' }, rows)
		]);
	},

	/* 把卡片的某个字段整体替换为一段文本（可附带颜色类）。 */
	setField: function(field, text, cls) {
		field.textContent = text;
		field.className = 'cbi-value-field' + (cls ? ' ' + cls : '');
	},

	/* 同 setField，但接收若干子节点（流量行有两行文本）。 */
	setNodes: function(field, nodes) {
		field.className = 'cbi-value-field';

		while (field.firstChild)
			field.removeChild(field.firstChild);

		for (var i = 0; i < nodes.length; i++)
			field.appendChild(nodes[i]);
	},

	applyStatus: function(res, rates) {
		var f = this.statusFields;

		if (res == null) {
			this.setField(f.state, _('Status request failed'), 'nssecm-bad');
			this.setField(f.ecm, _('Unavailable'), 'nssecm-muted');
			this.setField(f.conns, _('Unavailable'), 'nssecm-muted');

			if (f.traffic != null)
				this.setField(f.traffic, _('Unavailable'), 'nssecm-muted');

			return;
		}

		if (!res.init)
			this.setField(f.state, _('Not installed'), 'nssecm-bad');
		else if (res.ecm.loaded)
			this.setField(f.state, _('Running'), 'nssecm-ok');
		else
			this.setField(f.state, _('Not running'), 'nssecm-bad');

		this.setField(f.ecm,
			res.ecm.modules.length ? res.ecm.modules.join(', ') : _('Not loaded'),
			res.ecm.loaded ? 'nssecm-ok' : 'nssecm-bad');

		/* connection_count 是 ECM 数据库里已卸载（硬件加速）的连接数；
		 * connection_count_simple 再按协议拆分。debugfs 读不到时为 null。 */
		if (res.ecm.connections == null) {
			this.setField(f.conns, _('Unavailable'), 'nssecm-muted');
		}
		else if (res.ecm.tcp != null) {
			this.setField(f.conns,
				_('%d total (TCP %d / UDP %d / other %d)').format(
					res.ecm.total != null ? res.ecm.total : res.ecm.connections,
					res.ecm.tcp, res.ecm.udp != null ? res.ecm.udp : 0,
					res.ecm.other != null ? res.ecm.other : 0),
				res.ecm.connections > 0 ? 'nssecm-ok' : '');
		}
		else {
			this.setField(f.conns, String(res.ecm.connections),
				res.ecm.connections > 0 ? 'nssecm-ok' : '');
		}

		if (f.traffic != null) {
			if (!res.nss.stats || res.nss.rx_bytes == null || res.nss.tx_bytes == null) {
				this.setField(f.traffic, _('Unavailable'), 'nssecm-muted');
			}
			else {
				var nodes = [];

				if (rates != null)
					nodes.push(E('div', {},
						_('RX %s/s / TX %s/s').format(
							this.formatBytes(rates.rx), this.formatBytes(rates.tx))));

				nodes.push(E('div', { 'class': rates != null ? 'nssecm-muted' : '' },
					_('Total RX %s / TX %s').format(
						this.formatBytes(res.nss.rx_bytes),
						this.formatBytes(res.nss.tx_bytes))));

				this.setNodes(f.traffic, nodes);
			}
		}
	},

	/*
	 * 每 5 秒取一次状态。n2h 的累计字节数每次相减即得速率；计数器回绕
	 * （负增量）或采样间隔太短（同一次页面初始化里的重复调用）时不显示速率。
	 */
	refreshStatus: function() {
		var self = this;

		return callStatus().catch(function() {
			return null;
		}).then(function(res) {
			var now = Date.now();
			var prev = self._prevStatus;
			var rates = null;

			if (res != null && res.nss.stats && prev != null &&
			    res.nss.rx_bytes != null && prev.rx_bytes != null) {
				var dt = (now - prev.time) / 1000;
				var rx = res.nss.rx_bytes - prev.rx_bytes;
				var tx = res.nss.tx_bytes - prev.tx_bytes;

				if (dt >= 1 && rx >= 0 && tx >= 0)
					rates = { rx: rx / dt, tx: tx / dt };
			}

			self._prevStatus = {
				time: now,
				rx_bytes: res != null ? res.nss.rx_bytes : null,
				tx_bytes: res != null ? res.nss.tx_bytes : null
			};

			self.applyStatus(res, rates);
		});
	},

	/*
	 * form.Map 在保存后会调用 renderContents() 清空并重建自己的 DOM，直接
	 * insertBefore 进去的卡片会被一并清掉。包一层 renderContents，在每次
	 * 重建之后把卡片重新放到描述文字后面、Global Settings 前面。
	 */
	attachStatus: function(node) {
		var self = this;
		var rebuild = (this.statusCard == null || this.statusCard.parentNode !== node);

		if (rebuild) {
			this.statusCard = this.buildStatus();

			var anchor = node.querySelector('.cbi-map-descr') ||
				node.querySelector('h2') || node.firstChild;

			node.insertBefore(this.statusCard,
				anchor != null ? anchor.nextSibling : node.firstChild);

			this.refreshStatus();
		}

		if (!this._polling) {
			this._polling = true;
			poll.add(function() {
				return self.refreshStatus();
			}, 5);
		}
	},

	/*
	 * 把后端的引擎探测结果转成下拉项的取值。返回 null 表示探测失败或一个
	 * 引擎都没探到（例如驱动编进内核、厂商模块目录布局不认识），此时保留
	 * 全部选项，检测盲区不能把用户锁在页面外。
	 *
	 * 混合模式只有两个半边都探测到才出现；auto 永远保留，它是 init 脚本
	 * 自选引擎时的合法取值。
	 */
	availableEngines: function() {
		var e = this.engines;

		if (e == null || (!e.nss && !e.sfe && !e.ppe))
			return null;

		var out = [ 'auto' ];

		if (e.nss)
			out.push('nss');

		if (e.sfe)
			out.push('sfe');

		if (e.ppe)
			out.push('ppe');

		if (e.nss && e.sfe)
			out.push('nss-sfe');

		if (e.ppe && e.sfe)
			out.push('ppe-sfe');

		return out;
	},

	render: function() {
		var self = this;
		var m, s, o;

		this.setupStyle();

		m = new form.Map('ecm', _('NSS ECM Control'),
			_('Setting NSS ECM Acceleration Engine'));

		s = m.section(form.TypedSection, 'ecm', _('Global Settings'));
		s.anonymous = true;
		s.addremove = false;

		/*
		 * 只为本机探测到的引擎生成下拉项。当前配置值即使探测不到也保留，
		 * 并标注 unsupported：否则表单会显示成第一个选项，用户一保存就把
		 * 配置悄悄改写了。
		 */
		var engines = this.availableEngines();
		var labels = {
			'auto': _('Auto'),
			'nss': _('NSS Mode'),
			'sfe': _('SFE Mode'),
			'ppe': _('PPE Mode'),
			'nss-sfe': _('NSS+SFE Hydrid Mode'),
			'ppe-sfe': _('PPE+SFE Hydrid Mode')
		};
		var values = engines != null ? engines.slice()
			: [ 'auto', 'nss', 'sfe', 'ppe', 'nss-sfe', 'ppe-sfe' ];
		var sections = s.cfgsections();
		var current = sections.length
			? uci.get('ecm', sections[0], 'acceleration_engine')
			: null;

		if (current != null && values.indexOf(current) < 0)
			values.push(current);

		o = s.option(form.ListValue, 'acceleration_engine', _('Acceleration Engine'));

		values.forEach(function(value) {
			var label = labels[value] || value;

			if (engines != null && engines.indexOf(value) < 0)
				label = _('%s (unsupported on this device)').format(label);

			o.value(value, label);
		});

		o.default = 'auto';
		o.description = _('Acceleration Engine Mode') +
			(engines != null
				? ' ' + _('Only engines detected on this device are listed.')
				: '');

		o = s.option(form.Value, 'max_con', _('Max TCP Connection'));
		o.datatype = 'range(1,655350)';
		o.rmempty = false;
		o.placeholder = '65535';
		o.default = '65535';
		o.description = _('This parameter limits the maximum number of connections that TCP can have open at the same time');

		/* 暂未启用的选项，保留备查：
		o = s.option(form.Flag, 'wifi_plugin', 'Wireless Hardware Acceleration');
		o.default = '1';
		o.description = 'Wireless Hardware Acceleration Plugin';

		o = s.option(form.Flag, 'ipv6_acc', 'IPv6 NAT Hardware Acceleration');
		o.default = '1';
		o.description = 'IPv6 NAT Hardware Acceleration';
		*/

		o = s.option(form.Flag, 'bridge_acc', _('UDP Bridge Hardware Redirect Offload'));
		o.default = '1';
		o.rmempty = false;
		o.description = _('Afford NATloopback/UDP Relay/Docker Network etc.');

		/* 暂未启用的选项，保留备查：
		o = s.option(form.Flag, 'ovs_acc', 'Open vSwitch Acceleration');
		o.default = '1';
		o.description = 'Open vSwitch Acceleration Setting';

		o = s.option(form.Flag, 'ovpn_acc', 'OpenVPN Acceleration');
		o.default = '1';
		o.description = 'OpenVPN Acceleration Setting';

		o = s.option(form.Flag, 'mwan_acc', 'Multi WAN (MWAN3) Acceleration');
		o.default = '1';
		o.description = 'Multi WAN Acceleration Setting';
		*/

		o = s.option(form.ListValue, 'sfp1_mode', _('SFP1 Port Speed Mode'));
		o.value('auto', _('Auto'));
		o.value('1000', _('Force 1Gbps'));
		o.value('2500', _('Force 2.5Gbps'));
		o.value('5000', _('Force 5Gbps'));
		o.value('10000', _('Force 10GBps'));
		o.default = 'auto';

		o = s.option(form.ListValue, 'sfp2_mode', _('SFP2 Port Speed Mode'));
		o.value('auto', _('Auto'));
		o.value('1000', _('Force 1Gbps'));
		o.value('2500', _('Force 2.5Gbps'));
		o.value('5000', _('Force 5Gbps'));
		o.value('10000', _('Force 10GBps'));
		o.default = 'auto';

		var renderContents = m.renderContents.bind(m);

		m.renderContents = function() {
			return renderContents().then(function(node) {
				self.attachStatus(node);
				return node;
			});
		};

		return m.render();
	},

	/*
	 * 提交后重启 ECM 服务。
	 *
	 * handleSaveApply 本来就返回 Promise，直接串起来即可，也能把失败暴露到页面上；
	 * 但重启会短暂打断转发，故放到保存成功之后，且不因失败而回滚已提交的配置。
	 */
	handleSaveApply: function(ev, mode) {
		var self = this;

		return this.super('handleSaveApply', [ ev, mode ]).then(function() {
			return fs.exec('/etc/init.d/qca-nss-ecm', [ 'restart' ]).catch(function(err) {
				ui.addNotification(null,
					E('p', _('Configuration saved, but restarting the ECM service failed: %s').format(err.message)),
					'warning');
			});
		}).then(function() {
			/* 重启后 n2h 计数器归零，丢掉旧采样基线；并立即刷新一次状态，
			 * 不等 5 秒轮询，让「NSS ECM 服务」马上显示运行中/未运行。 */
			self._prevStatus = null;

			if (self.statusFields != null)
				return self.refreshStatus();
		});
	}
});

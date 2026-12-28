'use strict';
'require view';
'require form';
'require uci';
'require poll';
'require rpc';
'require ui';

/*
 * NSS ECM Control -- Qualcomm NSS ECM 硬件加速引擎的 JS 版 LuCI 表单。
 *
 * 配置后端刻意保持原样：仍读写 UCI 配置 ecm（/etc/config/ecm），仍通过
 * ucitrack 在配置变更后重启 /etc/init.d/qca-nss-ecm。这两者由 Qualcomm 的
 * kmod-qca-nss-ecm-* 包提供，不属于本应用；改名会让页面在真机上失效。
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

var callDetails = rpc.declare({
	object: 'luci.nssecm',
	method: 'details',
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
	 * The status card, form spacing and mobile layout live in a packaged
	 * stylesheet. Marking the body lets the modal bottom-sheet and page action
	 * rules apply only while this view is open. Colours come from the active
	 * LuCI theme (bootstrap or argon 3.x), so light/dark switches are automatic.
	 */
	injectStylesheet: function() {
		if (document.body != null && document.body.classList != null)
			document.body.classList.add('nssecm-page-active');

		/*
		 * Safe-area insets only become non-zero when the viewport opts into
		 * cover mode. The stylesheet pads our page, header, actions and bottom
		 * sheet accordingly, so theme chrome does not slide under a notch.
		 */
		var viewport = document.querySelector('meta[name="viewport"]');

		if (viewport != null) {
			var content = viewport.getAttribute('content') || '';

			if (!/viewport-fit\s*=/i.test(content))
				viewport.setAttribute('content',
					(content ? content + ', ' : '') + 'viewport-fit=cover');
		}

		if (document.querySelector('link[data-nssecm-style]') != null)
			return;

		document.head.appendChild(E('link', {
			'rel': 'stylesheet',
			'type': 'text/css',
			'href': L.resource('view/nssecm/nssecm.css'),
			'data-nssecm-style': ''
		}));
	},

	/* 后端只返回稳定的诊断代码，这里集中映射成界面语言。未知代码忽略，
	 * 避免旧版/新版前后端混用时展示裸露的内部标识。 */
	issueText: function(code) {
		var texts = {
			'init-missing': _('ECM init script is not installed'),
			'ecm-not-running': _('ECM service is not running'),
			'ecm-db-unavailable': _('ECM connection database is unavailable'),
			'connections-unavailable': _('ECM connection count is unavailable')
		};

		return Object.prototype.hasOwnProperty.call(texts, code) ? texts[code] : null;
	},

	diagnosticTexts: function(res) {
		var out = [];
		var issues = res != null && Array.isArray(res.issues) ? res.issues : [];

		for (var i = 0; i < issues.length; i++) {
			var text = this.issueText(issues[i]);

			if (text != null)
				out.push(text);
		}

		return out;
	},

	/* 按需加载的原始诊断文本；任何字段缺失都回退为 Unavailable。 */
	formatDetails: function(d) {
		if (d == null)
			return _('Unavailable');

		var parts = [];

		if (d.n2h != null && d.n2h !== '')
			parts.push('== n2h stats ==\n' + d.n2h);

		if (d.ecm_db != null) {
			var lines = [ '== ECM DB ==' ];

			if (d.ecm_db.connection_count != null)
				lines.push('connection_count: ' + d.ecm_db.connection_count);

			if (d.ecm_db.connection_count_simple != null)
				lines.push('connection_count_simple: ' + d.ecm_db.connection_count_simple);

			if (lines.length > 1)
				parts.push(lines.join('\n'));
		}

		return parts.length ? parts.join('\n\n') : _('Unavailable');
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
	 *
	 * 布局与 TurboACC 的运行状态卡片一致：一个带服务状态圆点的表格。
	 * 窄屏下状态头部显示当前摘要并折叠表格，点击摘要可展开/收起。
	 */
	buildStatus: function() {
		var self = this;

		function row(label) {
			var value = E('td', { 'class': 'nssecm-status-value' });

			return {
				value: value,
				node: E('tr', {}, [
					E('th', { 'scope': 'row' }, label),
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
		var stateDot = E('span', { 'class': 'nssecm-dot is-off' });
		var stateText = E('span', {
			'class': 'nssecm-status-text nssecm-muted'
		}, '—');

		state.value.appendChild(stateDot);
		state.value.appendChild(stateText);

		var ecm = row(_('ECM Kernel Modules'));
		var conns = row(_('Offloaded Connections'));
		var diagnostics = row(_('Diagnostics'));
		var traffic = showTraffic ? row(_('NSS Host Traffic (n2h)')) : null;

		var summaryDot = E('span', { 'class': 'nssecm-dot is-off' });
		var summaryText = E('span', {
			'class': 'nssecm-status-summary nssecm-muted'
		}, '—');
		var toggle = E('button', {
			'type': 'button',
			'class': 'nssecm-status-toggle',
			'aria-expanded': 'true',
			'aria-controls': 'nssecm-status-body',
			'aria-label': _('Runtime Status')
		}, [
			summaryDot,
			summaryText,
			E('span', { 'class': 'nssecm-status-chevron', 'aria-hidden': 'true' })
		]);

		var rows = [
			state.node,
			ecm.node,
			conns.node,
			diagnostics.node
		];

		if (traffic != null)
			rows.push(traffic.node);

		var detailsPre = E('pre', {
			'id': 'nssecm-details',
			'class': 'nssecm-details',
			'hidden': true
		});

		detailsPre.hidden = true;
		var detailsToggle = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-neutral nssecm-details-toggle',
			'aria-expanded': 'false',
			'aria-controls': 'nssecm-details'
		}, _('Show Details'));

		detailsToggle.hidden = true;

		detailsToggle.addEventListener('click', function() {
			if (!detailsPre.hidden) {
				detailsPre.hidden = true;
				detailsToggle.textContent = _('Show Details');
				detailsToggle.setAttribute('aria-expanded', 'false');
				return;
			}

			detailsPre.hidden = false;
			detailsToggle.textContent = _('Hide Details');
			detailsToggle.setAttribute('aria-expanded', 'true');

			callDetails().catch(function() {
				return null;
			}).then(function(d) {
				if (!detailsPre.hidden)
					detailsPre.textContent = self.formatDetails(d);
			});
		});

		var body = E('div', {
			'id': 'nssecm-status-body',
			'class': 'nssecm-status-body'
		}, [
			E('table', { 'class': 'nssecm-status-table' }, [
				E('tbody', {}, rows)
			]),
			detailsToggle,
			detailsPre
		]);

		var card = E('div', { 'class': 'cbi-section nssecm-status' }, [
			E('div', { 'class': 'nssecm-status-header' }, [
				E('h3', {}, _('Runtime Status')),
				toggle
			]),
			body
		]);

		function setCollapsed(value) {
			collapsed = !!value;
			body.hidden = collapsed;
			card.classList.toggle('is-collapsed', collapsed);
			toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
		}

		/*
		 * A phone rotated to landscape (or a resized desktop window) must not
		 * stay stuck collapsed after the toggle button becomes hidden on wide
		 * screens. Follow the breakpoint in both directions.
		 */
		var media = typeof window != 'undefined' &&
			typeof window.matchMedia == 'function'
				? window.matchMedia('(max-width: 600px)')
				: null;
		var droppedMedia = this._statusMedia;

		if (droppedMedia != null && this._statusMediaListener != null) {
			if (typeof droppedMedia.removeEventListener == 'function')
				droppedMedia.removeEventListener('change', this._statusMediaListener);
			else if (typeof droppedMedia.removeListener == 'function')
				droppedMedia.removeListener(this._statusMediaListener);
		}

		this._statusMedia = media;
		this._statusMediaListener = null;

		var collapsed = media != null && media.matches;

		toggle.addEventListener('click', function() {
			setCollapsed(!collapsed);
		});

		if (media != null) {
			this._statusMediaListener = function(ev) {
				setCollapsed(ev.matches);
			};

			if (typeof media.addEventListener == 'function')
				media.addEventListener('change', this._statusMediaListener);
			else if (typeof media.addListener == 'function')
				media.addListener(this._statusMediaListener);
		}

		setCollapsed(collapsed);

		this.statusFields = {
			state: state.value,
			stateDot: stateDot,
			stateText: stateText,
			summaryDot: summaryDot,
			summaryText: summaryText,
			toggle: toggle,
			ecm: ecm.value,
			conns: conns.value,
			diagnostics: diagnostics.value,
			detailsToggle: detailsToggle,
			detailsPre: detailsPre,
			traffic: traffic != null ? traffic.value : null
		};

		return card;
	},

	/* 把表格的某个字段整体替换为一段文本（可附带颜色类）。 */
	setField: function(field, text, cls) {
		field.textContent = text;
		field.className = 'nssecm-status-value' + (cls ? ' ' + cls : '');
	},

	/* 仅在诊断出现异常（或状态请求失败）时显示详情按钮；
	 * 异常消失时同步收起已展开的原始数据面板。 */
	setDetailsVisible: function(visible) {
		var f = this.statusFields;

		if (f == null || f.detailsToggle == null)
			return;

		f.detailsToggle.hidden = !visible;

		if (!visible) {
			f.detailsPre.hidden = true;
			f.detailsToggle.textContent = _('Show Details');
			f.detailsToggle.setAttribute('aria-expanded', 'false');
		}
	},

	/* 同 setField，但接收若干子节点（流量行有两行文本）。 */
	setNodes: function(field, nodes) {
		field.className = 'nssecm-status-value';

		while (field.firstChild)
			field.removeChild(field.firstChild);

		for (var i = 0; i < nodes.length; i++)
			field.appendChild(nodes[i]);
	},

	/* 同时更新服务行和窄屏折叠头部的状态圆点与摘要文字。 */
	setService: function(text, textCls, dotCls) {
		var f = this.statusFields;

		f.stateDot.className = 'nssecm-dot' + (dotCls ? ' ' + dotCls : '');
		f.stateText.className = 'nssecm-status-text' + (textCls ? ' ' + textCls : '');
		f.stateText.textContent = text;

		f.summaryDot.className = 'nssecm-dot' + (dotCls ? ' ' + dotCls : '');
		f.summaryText.className = 'nssecm-status-summary' + (textCls ? ' ' + textCls : '');
		f.summaryText.textContent = text;

		if (f.toggle != null)
			f.toggle.setAttribute('aria-label', _('Runtime Status') + ': ' + text);
	},

	applyStatus: function(res, rates) {
		var f = this.statusFields;

		if (res == null) {
			this.setService(_('Status request failed'), 'nssecm-bad', 'is-bad');
			this.setField(f.ecm, _('Unavailable'), 'nssecm-muted');
			this.setField(f.conns, _('Unavailable'), 'nssecm-muted');
			this.setField(f.diagnostics, _('Unavailable'), 'nssecm-muted');
			this.setDetailsVisible(true);

			if (f.traffic != null)
				this.setField(f.traffic, _('Unavailable'), 'nssecm-muted');

			return;
		}

		if (!res.init)
			this.setService(_('Not installed'), 'nssecm-bad', 'is-bad');
		else if (res.ecm.loaded)
			this.setService(_('Running'), 'nssecm-ok', 'is-on');
		else
			this.setService(_('Not running'), 'nssecm-bad', 'is-bad');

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

		var issues = this.diagnosticTexts(res);

		if (f.diagnostics != null) {
			if (issues.length)
				this.setField(f.diagnostics, issues.join('; '), 'nssecm-warn');
			else
				this.setField(f.diagnostics, _('No issues detected'), 'nssecm-muted');
		}

		this.setDetailsVisible(issues.length > 0);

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

		this.injectStylesheet();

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

		return m.render().then(function(node) {
			return E('div', { 'class': 'nssecm-page' }, [ node ]);
		});
	}

	/*
	 * 保存并应用后不在这里手动重启 ECM：本包通过
	 * /usr/share/ucitrack/luci-app-nssecm.json 注册了 ecm 配置变更触发器，
	 * LuCI 提交配置并派发 config.change 后由 procd 调用
	 * /etc/init.d/qca-nss-ecm reload。这里若再调用一次 fs.exec，会与触发器
	 * 并发，导致 ECM 在配置提交后被连续卸载/加载两次。
	 */
});

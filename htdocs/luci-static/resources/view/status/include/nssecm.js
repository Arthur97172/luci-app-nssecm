'use strict';
'require baseclass';
'require rpc';

var callStatus = rpc.declare({
	object: 'luci.nssecm',
	method: 'status'
});

function formatBytes(n) {
	var units = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
	var i = 0;

	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i++;
	}

	return (i == 0 ? String(n) : n.toFixed(n < 10 ? 2 : 1)) + ' ' + units[i];
}

function issueText(code) {
	var texts = {
		'init-missing': _('ECM init script is not installed'),
		'ecm-not-running': _('ECM service is not running'),
		'ecm-db-unavailable': _('ECM connection database is unavailable'),
		'connections-unavailable': _('ECM connection count is unavailable')
	};

	return Object.prototype.hasOwnProperty.call(texts, code) ? texts[code] : null;
}

function connectionText(ecm) {
	if (ecm.connections == null)
		return _('Unavailable');

	if (ecm.tcp != null)
		return _('%d total (TCP %d / UDP %d / other %d)').format(
			ecm.total != null ? ecm.total : ecm.connections,
			ecm.tcp, ecm.udp != null ? ecm.udp : 0,
			ecm.other != null ? ecm.other : 0);

	return String(ecm.connections);
}

return baseclass.extend({
	title: _('NSS ECM Control'),

	load: function() {
		return L.resolveDefault(callStatus(), null);
	},

	render: function(st) {
		if (st == null || st.ecm == null)
			return null;

		var ecm = st.ecm;
		var nss = st.nss || {};
		var issues = Array.isArray(st.issues) ? st.issues : [];
		var issueLines = [];
		var stateText;

		for (var i = 0; i < issues.length; i++) {
			var text = issueText(issues[i]);

			if (text != null)
				issueLines.push(text);
		}

		if (!st.init)
			stateText = _('Not installed');
		else if (ecm.loaded)
			stateText = _('Running');
		else
			stateText = _('Not running');

		var fields = [
			[ _('NSS ECM Service'), E('a', {
				'href': L.url('admin', 'network', 'nssecm')
			}, stateText) ],
			[ _('ECM Kernel Modules'),
				Array.isArray(ecm.modules) && ecm.modules.length
					? ecm.modules.join(', ')
					: _('Not loaded') ],
			[ _('Offloaded Connections'), connectionText(ecm) ]
		];

		if (issueLines.length > 0)
			fields.push([ _('Diagnostics'), issueLines.join('; ') ]);

		if (nss.stats && nss.rx_bytes != null && nss.tx_bytes != null)
			fields.push([ _('NSS Host Traffic (n2h)'),
				_('Total RX %s / TX %s').format(
					formatBytes(nss.rx_bytes), formatBytes(nss.tx_bytes)) ]);

		var rows = fields.map(function(field) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '33%' }, field[0]),
				E('td', { 'class': 'td left' }, field[1])
			]);
		});

		return E('table', { 'class': 'table' }, rows);
	}
});

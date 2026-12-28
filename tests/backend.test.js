'use strict';

const { ok, eq, summary, read } = require('./lib');

const backend = read('root/usr/share/rpcd/ucode/luci.nssecm');

function n2hRegex(field) {
	const m = backend.match(
		new RegExp('\\b' + field + ':\\s*int_field\\(n2h,\\s*(\\/[^\\n]+?\\/)\\)'));

	if (m == null)
		return null;

	const literal = m[1];
	const end = literal.lastIndexOf('/');

	return new RegExp(literal.slice(1, end));
}

function capture(re, text) {
	const m = re != null ? re.exec(text) : null;

	return m != null ? Number(m[1]) : null;
}

module.exports = async function() {
	const fields = {
		rx_bytes: 101,
		tx_bytes: 202,
		rx_pkts: 303,
		tx_pkts: 404
	};

	const abbreviated = [
		'n2h_rx_byts = 101',
		'n2h_tx_byts = 202',
		'n2h_rx_pkts = 303',
		'n2h_tx_pkts = 404'
	].join('\n');

	const expanded = [
		'n2h_rx_bytes = 101',
		'n2h_tx_bytes = 202',
		'n2h_rx_packets = 303',
		'n2h_tx_packets = 404'
	].join('\n');

	const reversed = [
		'n2h_rx_packets = 11',
		'n2h_raw_bytes = 999',
		'n2h_rx_bytes = 12'
	].join('\n');

	for (const field of Object.keys(fields)) {
		const re = n2hRegex(field);

		ok(re != null, 'status parses ' + field + ' from the n2h stats');

		eq(capture(re, abbreviated), fields[field],
			field + ' accepts the abbreviated QSDK 13 spelling');
		eq(capture(re, expanded), fields[field],
			field + ' accepts the full spelling');
	}

	eq(capture(n2hRegex('rx_bytes'), reversed), 12,
		'rx_bytes does not match unrelated n2h_rx_packets or n2h_raw_bytes lines');

	ok(backend.indexOf("'/sys/kernel/debug/ecm/ecm_db'") >= 0 &&
	   backend.indexOf("'/proc/sys/net/ecm/ecm_db'") >= 0,
		'ECM DB reads fall back between debugfs and procfs');

	for (const code of [
		'init-missing',
		'ecm-not-running',
		'ecm-db-unavailable',
		'connections-unavailable'
	])
		ok(backend.indexOf("'" + code + "'") >= 0,
			'backend reports the ' + code + ' diagnostic code');

	ok(/details:\s*\{/.test(backend),
		'backend exposes a read-only details method');
	ok(backend.indexOf('substr(') >= 0 &&
	   backend.indexOf('/sys/kernel/debug/qca-nss-drv/stats/n2h') >= 0,
		'details reads and bounds the raw n2h stats');

	summary('backend');
};

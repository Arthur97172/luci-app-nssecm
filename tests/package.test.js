'use strict';

const { ok, eq, summary, read } = require('./lib');

module.exports = async function() {
	const trigger = JSON.parse(read('root/usr/share/ucitrack/luci-app-nssecm.json'));

	eq(trigger.config, 'ecm', 'ucitrack trigger watches the ecm config');
	eq(trigger.init, 'qca-nss-ecm', 'ucitrack trigger reloads qca-nss-ecm');

	const defaults = read('root/etc/uci-defaults/luci-nssecm');

	ok(defaults.includes('/etc/init.d/ucitrack restart'),
		'uci-defaults registers the ucitrack trigger on first boot');

	const acl = JSON.parse(read('root/usr/share/rpcd/acl.d/luci-app-nssecm.json'))['luci-app-nssecm'];

	eq(acl.read.ubus['luci.nssecm'], [ 'status', 'engines' ],
		'ACL grants only the read-only status and engines backend methods');
	eq(acl.write.uci, [ 'ecm' ], 'ACL permits saving the ecm UCI config');
	ok(acl.write.file == null,
		'ACL does not grant direct execution of the ECM init script');

	summary('package');
};

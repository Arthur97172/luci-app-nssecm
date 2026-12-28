'use strict';

const { ok, eq, summary, read, exists } = require('./lib');

module.exports = async function() {
	const trigger = JSON.parse(read('root/usr/share/ucitrack/luci-app-nssecm.json'));

	eq(trigger.config, 'ecm', 'ucitrack trigger watches the ecm config');
	eq(trigger.init, 'qca-nss-ecm', 'ucitrack trigger reloads qca-nss-ecm');

	const defaults = read('root/etc/uci-defaults/luci-nssecm');

	ok(defaults.includes('/etc/init.d/ucitrack restart'),
		'uci-defaults registers the ucitrack trigger on first boot');

	const acl = JSON.parse(read('root/usr/share/rpcd/acl.d/luci-app-nssecm.json'))['luci-app-nssecm'];

	eq(acl.read.ubus['luci.nssecm'], [ 'status', 'engines', 'details' ],
		'ACL grants only the read-only status, engines and details backend methods');
	eq(acl.write.uci, [ 'ecm' ], 'ACL permits saving the ecm UCI config');
	ok(acl.write.file == null,
		'ACL does not grant direct execution of the ECM init script');

	const makefile = read('Makefile');
	const postinstMatch = makefile.match(
		/define Package\/luci-app-nssecm\/postinst\n[\s\S]*?\nendef/);

	ok(postinstMatch != null, 'Makefile defines a postinst hook for install-time refresh');
	ok(postinstMatch != null &&
	   makefile.indexOf(postinstMatch[0]) < makefile.indexOf('include $(TOPDIR)/feeds/luci/luci.mk'),
		'postinst is defined before luci.mk is included');

	const postinst = postinstMatch != null ? postinstMatch[0] : '';

	ok(postinst.indexOf('IPKG_INSTROOT') >= 0,
		'postinst skips runtime refreshes when installing into an image root');
	ok(postinst.indexOf('/etc/init.d/rpcd reload') >= 0,
		'postinst reloads rpcd so new ACL and ucode methods load immediately');
	ok(postinst.indexOf('/tmp/luci-indexcache') >= 0,
		'postinst clears the LuCI index cache');
	ok(postinst.indexOf('/tmp/luci-modulecache') >= 0,
		'postinst clears the LuCI module cache');
	ok(postinst.indexOf('/etc/config/ecm') < 0,
		'postinst never touches the vendor-owned ecm config');

	ok(exists('htdocs/luci-static/resources/view/status/include/nssecm.js'),
		'status overview include is packaged under htdocs');
	ok(!exists('htdocs/luci-static/resources/view/status/include/16_nssecm.js'),
		'legacy numbered status include name is removed');

	summary('package');
};

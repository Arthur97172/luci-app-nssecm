'use strict';

const { ok, eq, summary, read } = require('./lib');

const source = read('htdocs/luci-static/resources/view/nssecm.js');

function E() {
	return {};
}

function loadView() {
	const view = {
		extend: function(props) { return props; }
	};

	return new Function(
		'view', 'form', 'uci', 'fs', 'poll', 'rpc', 'ui', 'E', '_', 'document',
		source
	)(
		view,
		{},
		{},
		{},
		{ add: function() {} },
		{ declare: function() { return function() {}; } },
		{ addNotification: function() {} },
		E,
		function(s) { return s; },
		{}
	);
}

module.exports = async function() {
	const props = loadView();

	eq(typeof props.handleSaveApply, 'undefined',
		'view leaves Save & Apply to LuCI instead of restarting ECM alongside ucitrack');
	eq(typeof props.restartECM, 'undefined',
		'view does not define a manual ECM restart helper');
	ok(!/^\s*'require fs';/m.test(source),
		'view does not require fs once restart is delegated to ucitrack');

	const instance = Object.create(props);

	eq(instance.formatBytes(0), '0 B', 'formatBytes keeps byte values');
	eq(instance.formatBytes(1536), '1.50 KiB', 'formatBytes scales in 1024 steps');
	eq(instance.formatBytes(5 * 1024 * 1024), '5.00 MiB', 'formatBytes handles MiB');

	summary('view');
};

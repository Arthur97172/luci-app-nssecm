'use strict';

const { ok, eq, summary, read, exists } = require('./lib');

if (typeof String.prototype.format !== 'function') {
	String.prototype.format = function() {
		let i = 0;
		const args = arguments;

		return this.replace(/%[ds]/g, function() {
			return String(args[i++]);
		});
	};
}

const REL = 'htdocs/luci-static/resources/view/status/include/16_nssecm.js';

function MockNode(tag, attrs, children) {
	this.tagName = String(tag).toUpperCase();
	this.attrs = attrs || {};
	this.children = [];
	this._append(children);
	this._text = null;
}

Object.defineProperty(MockNode.prototype, 'textContent', {
	get: function() {
		if (this._text != null)
			return this._text;

		return this.children.map(function(child) {
			return typeof child === 'string' ? child : child.textContent;
		}).join('');
	},
	set: function(value) {
		this._text = value == null ? '' : String(value);
		this.children = [];
	}
});

function appendOne(node, child) {
	if (child == null)
		return;

	if (Array.isArray(child)) {
		for (let i = 0; i < child.length; i++)
			appendOne(node, child[i]);
		return;
	}

	if (child instanceof MockNode) {
		node.children.push(child);
		return;
	}

	node.children.push(String(child));
}

MockNode.prototype._append = function(children) {
	appendOne(this, children);
};

MockNode.prototype.appendChild = function(child) {
	appendOne(this, child);
	return child;
};

MockNode.prototype.getAttribute = function(key) {
	return Object.prototype.hasOwnProperty.call(this.attrs, key)
		? String(this.attrs[key])
		: null;
};

function findAll(node, predicate, out) {
	out = out || [];

	if (predicate(node))
		out.push(node);

	if (node instanceof MockNode) {
		for (let i = 0; i < node.children.length; i++) {
			if (node.children[i] instanceof MockNode)
				findAll(node.children[i], predicate, out);
		}
	}

	return out;
}

function setup(status, opts) {
	opts = opts || {};

	const env = {
		calls: [],
		status: status,
		fail: !!opts.fail
	};
	const baseclass = {
		extend: function(props) { return props; }
	};
	const rpc = {
		declare: function(decl) {
			return function() {
				env.calls.push(decl.object + '.' + decl.method);
				if (decl.method === 'status')
					return env.fail ? Promise.reject(new Error('rpc')) : Promise.resolve(env.status);
				return Promise.reject(new Error('unexpected rpc ' + decl.method));
			};
		}
	};
	const E = function(tag, attrs, children) {
		return new MockNode(tag, attrs, children);
	};
	const _ = function(text) { return text; };
	const L = {
		resolveDefault: function(promise, fallback) {
			return Promise.resolve(promise).catch(function() { return fallback; });
		},
		url: function() {
			return Array.prototype.slice.call(arguments).join('/');
		}
	};
	const source = read(REL);

	env.props = new Function(
		'baseclass', 'rpc', 'E', '_', 'L', 'document', 'window',
		source
	)(baseclass, rpc, E, _, L, {}, {});

	return env;
}

function rowMap(table) {
	const rows = findAll(table, function(n) { return n.tagName === 'TR'; });
	const map = {};

	rows.forEach(function(row) {
		const cells = findAll(row, function(n) {
			return n.tagName === 'TD' || n.tagName === 'TH';
		}).filter(function(n) { return n.tagName === 'TD'; });

		if (cells.length >= 2)
			map[cells[0].textContent] = cells[1];
	});

	return map;
}

module.exports = async function() {
	ok(exists(REL), 'status overview include exists');

	if (!exists(REL)) {
		summary('overview');
		return;
	}

	const source = read(REL);

	ok(!/[\u4e00-\u9fff]/.test(source),
		'overview include contains no hardcoded Chinese');
	ok(source.indexOf("rpc.declare({") >= 0 &&
	   source.indexOf("object: 'luci.nssecm'") >= 0 &&
	   source.indexOf("method: 'status'") >= 0,
		'overview include declares the read-only luci.nssecm.status RPC');
	ok(source.indexOf("title: _('NSS ECM Control')") >= 0,
		'overview title reuses the translated application title');

	const okEnv = setup({ init: true, ecm: { loaded: false, modules: [], connections: null } });

	eq(okEnv.props.title, 'NSS ECM Control', 'overview props expose the title');
	await okEnv.props.load();
	eq(okEnv.calls, [ 'luci.nssecm.status' ],
		'overview load calls the status backend');

	const failed = setup(null, { fail: true });

	eq(await failed.props.load(), null,
		'overview load resolves to null when the status RPC fails');

	eq(okEnv.props.render(null), null, 'overview render returns null without status data');
	eq(okEnv.props.render({}), null, 'overview render returns null when ecm data is absent');

	const base = {
		init: true,
		ecm: {
			loaded: true,
			modules: [ 'ecm' ],
			db: true,
			connections: 3,
			total: 3,
			tcp: 1,
			udp: 1,
			other: 1
		},
		nss: { loaded: false, stats: false },
		issues: []
	};

	const table = okEnv.props.render(base);
	const rows = rowMap(table);

	eq(Object.keys(rows), [
		'NSS ECM Service',
		'ECM Kernel Modules',
		'Offloaded Connections'
	], 'overview renders the core runtime rows without NSS traffic');

	eq(rows['NSS ECM Service'].textContent, 'Running',
		'overview service row shows the running state');
	eq(rows['ECM Kernel Modules'].textContent, 'ecm',
		'overview lists loaded ECM modules');
	eq(rows['Offloaded Connections'].textContent,
		'3 total (TCP 1 / UDP 1 / other 1)',
		'overview renders the connection breakdown');

	const links = findAll(rows['NSS ECM Service'], function(n) {
		return n.tagName === 'A';
	});

	eq(links.length, 1, 'overview service state links to the detail page');
	eq(links[0].getAttribute('href'), 'admin/network/nssecm',
		'overview link targets the nssecm view');

	const issuesTable = okEnv.props.render(Object.assign({}, base, {
		issues: [ 'ecm-db-unavailable', 'connections-unavailable' ]
	}));
	const issueRows = rowMap(issuesTable);

	eq(issueRows['Diagnostics'].textContent,
		'ECM connection database is unavailable; ECM connection count is unavailable',
		'overview translates backend issue codes into diagnostics');
	ok(issueRows['NSS Host Traffic (n2h)'] == null,
		'overview omits the traffic row when n2h stats are unavailable');

	const trafficTable = okEnv.props.render(Object.assign({}, base, {
		nss: { loaded: true, stats: true, rx_bytes: 2048, tx_bytes: 1024 }
	}));
	const trafficRows = rowMap(trafficTable);

	eq(trafficRows['NSS Host Traffic (n2h)'].textContent,
		'Total RX 2.00 KiB / TX 1.00 KiB',
		'overview shows cumulative n2h traffic when available');

	const downTable = okEnv.props.render({
		init: true,
		ecm: { loaded: false, modules: [], connections: null },
		nss: { loaded: false, stats: false },
		issues: [ 'ecm-not-running' ]
	});
	const downRows = rowMap(downTable);

	eq(downRows['NSS ECM Service'].textContent, 'Not running',
		'overview renders an installed but stopped service');
	eq(downRows['ECM Kernel Modules'].textContent, 'Not loaded',
		'overview says modules are not loaded when empty');
	eq(downRows['Offloaded Connections'].textContent, 'Unavailable',
		'overview distinguishes unavailable connections from zero');
	eq(downRows['Diagnostics'].textContent, 'ECM service is not running',
		'overview shows the ecm-not-running diagnosis');

	const absentRows = rowMap(okEnv.props.render({
		init: false,
		ecm: { loaded: false, modules: [], connections: null },
		nss: { loaded: false, stats: false },
		issues: [ 'init-missing' ]
	}));

	eq(absentRows['NSS ECM Service'].textContent, 'Not installed',
		'overview renders Not installed when the init script is missing');
	eq(absentRows['Diagnostics'].textContent, 'ECM init script is not installed',
		'overview shows the init-missing diagnosis');

	summary('overview');
};

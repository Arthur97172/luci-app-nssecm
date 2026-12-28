'use strict';

const { ok, eq, summary, read, exists } = require('./lib');

const source = read('htdocs/luci-static/resources/view/nssecm.js');
const css = read('htdocs/luci-static/resources/view/nssecm/nssecm.css');

/* The view uses LuCI's String.prototype.format extension in applyStatus(). */
if (typeof String.prototype.format !== 'function') {
	String.prototype.format = function() {
		let i = 0;
		const args = arguments;

		return this.replace(/%[ds]/g, function() {
			return String(args[i++]);
		});
	};
}

function MockClassList(node) {
	this.node = node;
	this.items = [];
}

MockClassList.prototype.add = function() {
	for (let i = 0; i < arguments.length; i++) {
		if (this.items.indexOf(arguments[i]) < 0)
			this.items.push(arguments[i]);
	}
	this.node.attrs.class = this.items.join(' ');
};

MockClassList.prototype.remove = function() {
	for (let i = 0; i < arguments.length; i++) {
		const idx = this.items.indexOf(arguments[i]);

		if (idx >= 0)
			this.items.splice(idx, 1);
	}
	this.node.attrs.class = this.items.join(' ');
};

MockClassList.prototype.contains = function(cls) {
	return this.items.indexOf(cls) >= 0;
};

MockClassList.prototype.toggle = function(cls, force) {
	const want = force === undefined ? !this.contains(cls) : !!force;

	if (want)
		this.add(cls);
	else
		this.remove(cls);

	return want;
};

function MockNode(tag, attrs, children) {
	this.tagName = String(tag).toUpperCase();
	this.attrs = {};
	this.children = [];
	this.parentNode = null;
	this.hidden = false;
	this.listeners = {};
	this.classList = new MockClassList(this);
	this.id = null;

	if (attrs != null) {
		for (const key in attrs)
			this.setAttribute(key, attrs[key]);
	}

	this._append(children);
}

Object.defineProperty(MockNode.prototype, 'className', {
	get: function() { return this.classList.items.join(' '); },
	set: function(value) {
		this.classList.items = String(value == null ? '' : value)
			.trim().split(/\s+/).filter(function(part) { return !!part; });
		this.attrs.class = this.className;
	}
});

Object.defineProperty(MockNode.prototype, 'textContent', {
	get: function() {
		return this.children.map(function(child) {
			return typeof child === 'string' ? child : child.textContent;
		}).join('');
	},
	set: function(value) {
		this.children = value === '' || value == null ? [] : [ String(value) ];
	}
});

Object.defineProperty(MockNode.prototype, 'firstChild', {
	get: function() { return this.children.length ? this.children[0] : null; }
});

Object.defineProperty(MockNode.prototype, 'nextSibling', {
	get: function() {
		if (this.parentNode == null)
			return null;
		const idx = this.parentNode.children.indexOf(this);

		if (idx < 0 || idx + 1 >= this.parentNode.children.length)
			return null;

		return this.parentNode.children[idx + 1];
	}
});

MockNode.prototype.setAttribute = function(key, value) {
	if (key === 'class') {
		this.className = value;
		return;
	}

	this.attrs[key] = value == null ? '' : String(value);

	if (key === 'id')
		this.id = this.attrs[key];
};

MockNode.prototype.getAttribute = function(key) {
	if (key === 'class')
		return this.className;

	return Object.prototype.hasOwnProperty.call(this.attrs, key)
		? this.attrs[key]
		: null;
};

MockNode.prototype.hasAttribute = function(key) {
	return key === 'class'
		? this.classList.items.length > 0
		: Object.prototype.hasOwnProperty.call(this.attrs, key);
};

MockNode.prototype._append = function(children) {
	if (children == null)
		return;

	if (Array.isArray(children)) {
		for (let i = 0; i < children.length; i++)
			this._append(children[i]);
		return;
	}

	if (children instanceof MockNode) {
		this.appendChild(children);
		return;
	}

	if (typeof children === 'string' || typeof children === 'number')
		this.children.push(String(children));
};

MockNode.prototype.appendChild = function(child) {
	if (!(child instanceof MockNode))
		return this.appendChild(new MockNode('span', {}, String(child)));

	child.parentNode = this;
	this.children.push(child);
	return child;
};

MockNode.prototype.removeChild = function(child) {
	const idx = this.children.indexOf(child);

	if (idx >= 0) {
		this.children.splice(idx, 1);
		if (child instanceof MockNode)
			child.parentNode = null;
	}

	return child;
};

MockNode.prototype.insertBefore = function(newNode, refNode) {
	if (refNode == null || this.children.indexOf(refNode) < 0)
		return this.appendChild(newNode);

	newNode.parentNode = this;
	this.children.splice(this.children.indexOf(refNode), 0, newNode);
	return newNode;
};

MockNode.prototype.addEventListener = function(type, fn) {
	if (this.listeners[type] == null)
		this.listeners[type] = [];

	this.listeners[type].push(fn);
};

MockNode.prototype.removeEventListener = function(type, fn) {
	const list = this.listeners[type];

	if (list == null)
		return;

	const idx = list.indexOf(fn);

	if (idx >= 0)
		list.splice(idx, 1);
};

MockNode.prototype.dispatch = function(type, event) {
	const list = (this.listeners[type] || []).slice();

	for (let i = 0; i < list.length; i++)
		list[i].call(this, event || {});
};

MockNode.prototype.querySelector = function(selector) {
	const self = this;
	let match = null;

	function visit(node) {
		if (match != null || !(node instanceof MockNode))
			return;

		if (selector.charAt(0) === '.') {
			if (node.classList.contains(selector.slice(1))) {
				match = node;
				return;
			}
		}
		else if (node.tagName === selector.toUpperCase()) {
			match = node;
			return;
		}

		for (let i = 0; i < node.children.length; i++)
			visit(node.children[i]);
	}

	for (let i = 0; i < this.children.length; i++)
		visit(this.children[i]);

	return match;
};

function createDocument(viewportContent) {
	const body = new MockNode('body');
	const head = new MockNode('head');
	const doc = {
		body: body,
		head: head,
		_viewport: null,
		querySelector: function(selector) {
			if (selector === 'meta[name="viewport"]')
				return doc._viewport;

			if (selector === 'link[data-nssecm-style]') {
				let found = null;

				(function scan(node) {
					if (found != null)
						return;

					for (let i = 0; i < node.children.length; i++) {
						const child = node.children[i];

						if (!(child instanceof MockNode))
							continue;

						if (child.tagName === 'LINK' && child.hasAttribute('data-nssecm-style')) {
							found = child;
							return;
						}

						scan(child);
					}
				})(head);

				return found;
			}

			return null;
		}
	};

	if (viewportContent !== null) {
		doc._viewport = new MockNode('meta', {
			'name': 'viewport',
			'content': viewportContent === undefined
				? 'width=device-width, initial-scale=1'
				: viewportContent
		});
	}

	return doc;
}

function createMedia(initial) {
	return {
		matches: !!initial,
		listeners: [],
		addEventListener: function(type, fn) {
			if (type === 'change')
				this.listeners.push(fn);
		},
		removeEventListener: function(type, fn) {
			if (type !== 'change')
				return;
			const idx = this.listeners.indexOf(fn);

			if (idx >= 0)
				this.listeners.splice(idx, 1);
		},
		fire: function(matches) {
			this.matches = !!matches;
			const list = this.listeners.slice();

			for (let i = 0; i < list.length; i++)
				list[i]({ matches: this.matches });
		},
		listenerCount: function() {
			return this.listeners.length;
		}
	};
}

function makeFakeForm(captured) {
	function Map(config, title, description) {
		this.config = config;
		this.title = title;
		this.description = description;
		this.node = new MockNode('div', { 'class': 'cbi-map', 'id': 'cbi-ecm' });
		captured.mapNode = this.node;
	}

	Map.prototype.section = function() {
		return {
			anonymous: false,
			addremove: true,
			cfgsections: function() { return [ 'cfg01' ]; },
			option: function() {
				return {
					values: [],
					value: function(v, l) { this.values.push([ v, l ]); },
					default: null,
					description: null,
					rmempty: true,
					placeholder: null
				};
			}
		};
	};

	Map.prototype.renderContents = function() {
		return Promise.resolve(this.node);
	};

	Map.prototype.render = function() {
		return this.renderContents().then(function() {
			return this.node;
		}.bind(this));
	};

	return {
		Map: Map,
		TypedSection: {},
		Value: {},
		ListValue: {},
		Flag: {}
	};
}

function setup(options) {
	options = options || {};

	const captured = {};
	const env = {
		mediaMatches: !!options.narrow,
		mediaList: [],
		statusResponse: options.statusResponse !== undefined ? options.statusResponse : null,
		enginesResponse: options.enginesResponse !== undefined ? options.enginesResponse : null,
		detailsResponse: options.detailsResponse !== undefined ? options.detailsResponse : null,
		detailsCalls: 0,
		poll: [],
		notifications: [],
		captured: captured
	};

	env.document = createDocument(
		Object.prototype.hasOwnProperty.call(options, 'viewport')
			? options.viewport
			: undefined
	);

	env.window = options.noMatchMedia
		? {}
		: {
			matchMedia: function(query) {
				const media = createMedia(env.mediaMatches);

				media.query = query;
				env.mediaList.push(media);
				return media;
			}
		};

	const view = { extend: function(props) { return props; } };
	const form = options.form || makeFakeForm(captured);
	const uci = {
		load: function() { return Promise.resolve(); },
		get: function() { return null; }
	};
	const poll = {
		add: function(fn, interval) {
			env.poll.push({ fn: fn, interval: interval });
		}
	};
	const rpc = {
		declare: function(decl) {
			return function() {
				if (decl.method === 'status')
					return Promise.resolve(env.statusResponse);

				if (decl.method === 'engines')
					return Promise.resolve(env.enginesResponse);

				if (decl.method === 'details') {
					env.detailsCalls++;
					return Promise.resolve(env.detailsResponse);
				}

				return Promise.resolve(null);
			};
		}
	};
	const ui = {
		addNotification: function(type, message) {
			env.notifications.push([ type, message ]);
		}
	};
	const L = {
		resource: function(path) {
			return '/luci-static/resources/' + path;
		}
	};
	const E = function(tag, attrs, children) {
		return new MockNode(tag, attrs, children);
	};
	const _ = function(text) { return text; };

	env.props = new Function(
		'view', 'form', 'uci', 'fs', 'poll', 'rpc', 'ui', 'E', '_',
		'document', 'L', 'window',
		source
	)(
		view, form, uci, {}, poll, rpc, ui, E, _, env.document, L, env.window
	);
	env.instance = Object.create(env.props);
	env.instance.engines = options.engines !== undefined ? options.engines : null;

	return env;
}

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

function findById(card, id) {
	return findAll(card, function(node) { return node.id === id; })[0] || null;
}

function block(cssText, selector) {
	const start = cssText.indexOf(selector);

	if (start < 0)
		return '';

	const open = cssText.indexOf('{', start);

	if (open < 0)
		return '';

	let depth = 0;

	for (let i = open; i < cssText.length; i++) {
		if (cssText[i] === '{')
			depth++;
		else if (cssText[i] === '}') {
			depth--;
			if (depth === 0)
				return cssText.slice(start, i + 1);
		}
	}

	return '';
}

function countMsgids(text) {
	const matches = text.match(/^msgid ".+"$/gm);
	return matches ? matches.length : 0;
}

module.exports = async function() {
	const props = setup().props;

	eq(typeof props.handleSaveApply, 'undefined',
		'view leaves Save & Apply to LuCI instead of restarting ECM alongside ucitrack');
	eq(typeof props.restartECM, 'undefined',
		'view does not define a manual ECM restart helper');
	ok(!/^\s*'require fs';/m.test(source),
		'view does not require fs once restart is delegated to ucitrack');

	ok(source.indexOf('Refreshed every 5 seconds.') < 0,
		'view no longer renders the "Refreshed every 5 seconds." footer text');
	ok(!/setupStyle\s*:/.test(source),
		'view injects a packaged stylesheet instead of an inline <style> block');
	ok(exists('htdocs/luci-static/resources/view/nssecm/nssecm.css'),
		'packaged stylesheet exists at view/nssecm/nssecm.css');

	/* formatBytes */

	const plain = setup().instance;

	eq(plain.formatBytes(0), '0 B', 'formatBytes keeps byte values');
	eq(plain.formatBytes(1536), '1.50 KiB', 'formatBytes scales in 1024 steps');
	eq(plain.formatBytes(5 * 1024 * 1024), '5.00 MiB', 'formatBytes handles MiB');

	/* injectStylesheet */

	{
		const env = setup();

		env.instance.injectStylesheet();

		ok(env.document.body.classList.contains('nssecm-page-active'),
			'injectStylesheet marks the body for page-scoped modal and action rules');
		eq(env.document._viewport.getAttribute('content'),
			'width=device-width, initial-scale=1, viewport-fit=cover',
			'injectStylesheet opts the viewport into safe-area cover mode');
		eq(env.document.head.children.length, 1,
			'injectStylesheet appends one stylesheet link');

		const link = env.document.head.children[0];

		eq(link.tagName, 'LINK', 'stylesheet node is a link element');
		eq(link.getAttribute('rel'), 'stylesheet', 'stylesheet link has rel=stylesheet');
		eq(link.getAttribute('type'), 'text/css', 'stylesheet link has type=text/css');
		eq(link.getAttribute('href'), '/luci-static/resources/view/nssecm/nssecm.css',
			'stylesheet link points at the packaged CSS resource');
		ok(link.hasAttribute('data-nssecm-style'),
			'stylesheet link carries the data-nssecm-style marker');

		env.instance.injectStylesheet();
		eq(env.document.head.children.length, 1,
			'injectStylesheet is idempotent once the link exists');
		eq(env.document._viewport.getAttribute('content'),
			'width=device-width, initial-scale=1, viewport-fit=cover',
			'viewport-fit=cover is not appended twice');
	}

	{
		const env = setup({ viewport: 'width=device-width,initial-scale=1,VIEWPORT-FIT=cover' });

		env.instance.injectStylesheet();
		eq(env.document._viewport.getAttribute('content'),
			'width=device-width,initial-scale=1,VIEWPORT-FIT=cover',
			'existing viewport-fit is detected case-insensitively and left untouched');
	}

	{
		const env = setup({ viewport: null });
		const existing = new MockNode('link', {
			'rel': 'stylesheet',
			'href': '/custom.css',
			'data-nssecm-style': ''
		});

		env.document.head.appendChild(existing);
		env.instance.injectStylesheet();

		eq(env.document.head.children.length, 1,
			'pre-existing stylesheet link prevents a duplicate link');
		ok(env.document.body.classList.contains('nssecm-page-active'),
			'body marker is still applied when the stylesheet link already exists');
	}

	/* buildStatus: TurboACC-style table */

	{
		const env = setup();
		const card = env.instance.buildStatus();
		const f = env.instance.statusFields;

		eq(card.className, 'cbi-section nssecm-status',
			'status card keeps the cbi-section card styling');
		eq(findAll(card, function(n) { return n.tagName === 'H3'; })[0].textContent,
			'Runtime Status', 'status card has a Runtime Status heading');
		eq(f.toggle.tagName, 'BUTTON', 'status header toggle is a button');
		eq(f.toggle.getAttribute('type'), 'button', 'status toggle is not a submit button');
		eq(f.toggle.getAttribute('aria-controls'), 'nssecm-status-body',
			'status toggle controls the status body id');
		eq(f.toggle.getAttribute('aria-expanded'), 'true',
			'status body starts expanded on wide screens');

		const body = findById(card, 'nssecm-status-body');

		ok(body != null, 'status body wrapper exists');
		eq(body.hidden, false, 'status body is visible by default on wide screens');

		const rows = findAll(card, function(n) { return n.tagName === 'TR'; });
		const labels = rows.map(function(row) { return row.children[0].textContent; });

		eq(labels, [
			'NSS ECM Service',
			'ECM Kernel Modules',
			'Offloaded Connections',
			'Diagnostics',
			'NSS Host Traffic (n2h)'
		], 'status table uses TurboACC-style header/value rows');
		eq(rows[0].children[0].tagName, 'TH', 'status row labels are table headers');
		eq(rows[0].children[0].getAttribute('scope'), 'row',
			'status row labels use scope=row');
		eq(rows[0].children[1].tagName, 'TD', 'status row values are table cells');
		eq(f.stateDot.className, 'nssecm-dot is-off', 'service row starts with a dot');
		eq(f.summaryDot.className, 'nssecm-dot is-off', 'summary starts with a dot');
		eq(f.traffic != null, true, 'traffic row is shown when NSS detection is unknown');

		eq(findAll(card, function(n) {
			return n.textContent.indexOf('Refreshed every 5 seconds.') >= 0;
		}).length, 0, 'status card no longer contains the refresh footer');
	}

	{
		const env = setup({ engines: { nss: false, sfe: true, ppe: false } });
		const card = env.instance.buildStatus();
		const rows = findAll(card, function(n) { return n.tagName === 'TR'; });

		eq(rows.length, 4, 'traffic row is hidden when the device has no NSS engine');
		eq(env.instance.statusFields.traffic, null,
			'hiding the traffic row clears its field handle');

		const labels = rows.map(function(row) { return row.children[0].textContent; });

		ok(labels.indexOf('NSS Host Traffic (n2h)') < 0,
			'hidden traffic row leaves no label behind');
	}

	{
		const env = setup({ engines: { nss: true, sfe: true, ppe: false } });
		const card = env.instance.buildStatus();
		const rows = findAll(card, function(n) { return n.tagName === 'TR'; });

		eq(rows.length, 5, 'traffic row stays visible when NSS is detected');
	}

	/* diagnostics and on-demand details */

	{
		const env = setup();
		const card = env.instance.buildStatus();
		const f = env.instance.statusFields;

		eq(f.diagnostics != null, true, 'status card exposes a diagnostics cell');
		eq(f.detailsToggle.tagName, 'BUTTON', 'status card has a details toggle button');
		eq(f.detailsToggle.getAttribute('type'), 'button',
			'details toggle is not a submit button');
		eq(f.detailsToggle.hidden, true,
			'details toggle starts hidden before diagnostics are known');
		eq(f.detailsToggle.getAttribute('aria-expanded'), 'false',
			'details are collapsed initially');
		eq(f.detailsToggle.textContent, 'Show Details', 'closed details toggle is labelled Show Details');
		eq(f.detailsPre.tagName, 'PRE', 'status card contains a preformatted details block');
		eq(f.detailsPre.hidden, true, 'details block starts hidden');
		eq(f.detailsPre.textContent, '', 'details block is empty until requested');
		eq(env.detailsCalls, 0, 'details are not fetched before the toggle is used');

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: true, connections: 0 },
			nss: { stats: false },
			issues: []
		}, null);

		eq(f.detailsToggle.hidden, true,
			'healthy status keeps the details toggle hidden');

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: false, connections: null },
			nss: { stats: false },
			issues: [ 'ecm-db-unavailable' ]
		}, null);

		eq(f.detailsToggle.hidden, false,
			'diagnostic issues reveal the details toggle');

		f.detailsToggle.dispatch('click');
		await Promise.resolve();
		await Promise.resolve();

		eq(env.detailsCalls, 1, 'opening details fetches the read-only details method once');
		eq(f.detailsToggle.textContent, 'Hide Details', 'open details toggle is labelled Hide Details');
		eq(f.detailsToggle.getAttribute('aria-expanded'), 'true',
			'open details toggle reports aria-expanded=true');
		eq(f.detailsPre.hidden, false, 'opening details reveals the details block');
		eq(f.detailsPre.textContent, 'Unavailable',
			'empty details response renders Unavailable');

		f.detailsToggle.dispatch('click');
		eq(f.detailsPre.hidden, true, 'clicking again hides the details block');
		eq(f.detailsToggle.textContent, 'Show Details', 'closed toggle returns to Show Details');
		eq(env.detailsCalls, 1, 'hiding details does not issue another RPC');

		f.detailsToggle.dispatch('click');
		await Promise.resolve();
		await Promise.resolve();

		eq(f.detailsPre.hidden, false, 'details can be opened again after hiding');
		eq(env.detailsCalls, 2, 'reopening details fetches fresh read-only data');

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: true, connections: 0 },
			nss: { stats: false },
			issues: []
		}, null);

		eq(f.detailsToggle.hidden, true,
			'clearing diagnostics hides the details toggle again');
		eq(f.detailsPre.hidden, true,
			'the open details block collapses when issues clear');
		eq(f.detailsToggle.textContent, 'Show Details',
			'hidden toggle resets to Show Details');
		eq(f.detailsToggle.getAttribute('aria-expanded'), 'false',
			'hidden toggle resets aria-expanded=false');
	}

	{
		const env = setup({
			detailsResponse: {
				n2h: 'n2h_rx_byts = 123',
				ecm_db: {
					connection_count: '5',
					connection_count_simple: 'tcp 4 udp 1 other 0 total 5'
				}
			}
		});
		const card = env.instance.buildStatus();
		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: false, connections: null },
			nss: { stats: false },
			issues: [ 'ecm-db-unavailable' ]
		}, null);

		eq(f.detailsToggle.hidden, false,
			'details test reveals the toggle through a diagnostic issue');

		f.detailsToggle.dispatch('click');
		await Promise.resolve();
		await Promise.resolve();

		ok(f.detailsPre.textContent.indexOf('n2h_rx_byts = 123') >= 0,
			'details block shows raw n2h stats');
		ok(f.detailsPre.textContent.indexOf('connection_count_simple: tcp 4 udp 1 other 0 total 5') >= 0,
			'details block shows raw ECM DB counters');
		ok(f.detailsPre.textContent.indexOf('connection_count: 5') >= 0,
			'details block shows the ECM connection count');
	}

	/* responsive collapse */

	{
		const env = setup({ narrow: true });
		const card = env.instance.buildStatus();
		const f = env.instance.statusFields;
		const body = findById(card, 'nssecm-status-body');
		const media = env.mediaList[0];

		eq(media.query, '(max-width: 600px)', 'status collapse follows the 600px breakpoint');
		eq(media.matches, true, 'narrow viewport is detected');
		eq(body.hidden, true, 'status body starts collapsed on narrow screens');
		ok(card.classList.contains('is-collapsed'), 'card is marked collapsed on narrow screens');
		eq(f.toggle.getAttribute('aria-expanded'), 'false',
			'collapsed toggle reports aria-expanded=false');
		eq(media.listenerCount(), 1, 'status card listens for breakpoint changes');

		f.toggle.dispatch('click');
		eq(body.hidden, false, 'tapping the status header expands the body on narrow screens');
		eq(card.classList.contains('is-collapsed'), false,
			'expanded card drops the is-collapsed class');
		eq(f.toggle.getAttribute('aria-expanded'), 'true',
			'expanded toggle reports aria-expanded=true');

		f.toggle.dispatch('click');
		eq(body.hidden, true, 'tapping the status header again collapses the body');

		media.fire(false);
		eq(body.hidden, false, 'widening past the breakpoint auto-expands the hidden body');
		eq(f.toggle.getAttribute('aria-expanded'), 'true',
			'auto-expanded toggle updates aria-expanded');

		media.fire(true);
		eq(body.hidden, true, 'narrowing again auto-collapses the body');

		const card2 = env.instance.buildStatus();

		eq(env.mediaList.length, 2, 'rebuilding the status card creates a new media query');
		eq(media.listenerCount(), 0, 'rebuilding removes the old breakpoint listener');
		eq(env.mediaList[1].listenerCount(), 1, 'new status card attaches its own listener');
		ok(findById(card2, 'nssecm-status-body').hidden === true,
			'rebuilt card starts collapsed on the current narrow breakpoint');
	}

	{
		const env = setup();
		const card = env.instance.buildStatus();
		const body = findById(card, 'nssecm-status-body');
		const media = env.mediaList[0];

		eq(body.hidden, false, 'wide status body starts expanded');
		eq(media.listenerCount(), 1, 'wide status card still tracks breakpoint changes');

		env.instance.statusFields.toggle.dispatch('click');
		eq(body.hidden, true, 'toggle can collapse the body on wide screens');
		media.fire(false);
		eq(body.hidden, false, 'breakpoint listener still expands after manual collapse');
	}

	{
		const env = setup({ noMatchMedia: true });
		const card = env.instance.buildStatus();
		const body = findById(card, 'nssecm-status-body');

		eq(body.hidden, false, 'without matchMedia the status body stays expanded');
		env.instance.statusFields.toggle.dispatch('click');
		eq(body.hidden, true, 'without matchMedia the toggle still collapses the body');
	}

	{
		const env = setup();
		const media = {
			matches: false,
			listeners: [],
			addListener: function(fn) { this.listeners.push(fn); },
			removeListener: function(fn) {
				const idx = this.listeners.indexOf(fn);

				if (idx >= 0)
					this.listeners.splice(idx, 1);
			}
		};

		env.window.matchMedia = function() { return media; };
		env.instance.buildStatus();
		eq(media.listeners.length, 1, 'legacy addListener breakpoint fallback is used');
		env.instance.buildStatus();
		eq(media.listeners.length, 1,
			'legacy removeListener fallback cleans up before reattaching');
	}

	/* applyStatus */

	{
		const env = setup();
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: true,
			ecm: {
				loaded: true,
				modules: [ 'ecm', 'ecm_edma' ],
				connections: 3,
				total: 3,
				tcp: 1,
				udp: 1,
				other: 1
			},
			nss: {
				stats: true,
				rx_bytes: 2048,
				tx_bytes: 1024
			}
		}, { rx: 1024, tx: 2048 });

		eq(f.stateText.textContent, 'Running', 'applyStatus renders a running service');
		eq(f.stateText.className, 'nssecm-status-text nssecm-ok',
			'running service text uses the ok class');
		eq(f.stateDot.className, 'nssecm-dot is-on',
			'running service dot is green');
		eq(f.summaryText.textContent, 'Running',
			'narrow-screen summary mirrors the service state');
		eq(f.summaryText.className, 'nssecm-status-summary nssecm-ok',
			'summary uses the same state colour class');
		eq(f.summaryDot.className, 'nssecm-dot is-on',
			'summary dot mirrors the service dot');
		eq(f.toggle.getAttribute('aria-label'), 'Runtime Status: Running',
			'toggle aria-label includes the current service state');
		eq(f.ecm.textContent, 'ecm, ecm_edma',
			'ECM module cell lists loaded modules');
		eq(f.ecm.className, 'nssecm-status-value nssecm-ok',
			'loaded module cell uses the ok class');
		eq(f.conns.textContent, '3 total (TCP 1 / UDP 1 / other 1)',
			'connection cell shows protocol breakdown');
		eq(f.conns.className, 'nssecm-status-value nssecm-ok',
			'non-zero connection cell uses the ok class');
		eq(f.traffic.children.length, 2,
			'Traffic cell has rate and total lines when rates are known');
		eq(f.traffic.children[0].textContent,
			'RX 1.00 KiB/s / TX 2.00 KiB/s',
			'traffic cell renders computed RX/TX rates');
		eq(f.traffic.children[1].textContent,
			'Total RX 2.00 KiB / TX 1.00 KiB',
			'traffic cell renders cumulative RX/TX bytes');
		eq(f.traffic.children[1].className, 'nssecm-muted',
			'cumulative traffic line is muted when rates are shown');
		eq(f.diagnostics.textContent, 'No issues detected',
			'healthy status reports no diagnostics issues');
		eq(f.diagnostics.className, 'nssecm-status-value nssecm-muted',
			'clean diagnostics are muted');
		eq(f.detailsToggle.hidden, true,
			'healthy status hides the details toggle');
	}

	{
		const env = setup({ engines: { nss: false } });
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: false, connections: null },
			nss: { loaded: true, stats: false },
			issues: [ 'ecm-db-unavailable', 'connections-unavailable' ]
		}, null);

		eq(f.diagnostics.textContent,
			'ECM connection database is unavailable; ECM connection count is unavailable',
			'applyStatus translates backend diagnostics issue codes');
		eq(f.diagnostics.className, 'nssecm-status-value nssecm-warn',
			'issues use the warning colour class');
		eq(f.detailsToggle.hidden, false,
			'diagnostic issues show the details toggle');
	}

	{
		const env = setup();
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], db: true, connections: 0 },
			nss: { loaded: true, stats: false },
			issues: []
		}, null);

		eq(f.diagnostics.textContent, 'No issues detected',
			'available zero connection count produces no diagnostic issue');
		eq(f.detailsToggle.hidden, true,
			'zero issues keep the details toggle hidden');
	}

	{
		const env = setup();
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: false,
			ecm: { loaded: false, modules: [], connections: null },
			nss: { stats: false }
		}, null);

		eq(f.stateText.textContent, 'Not installed',
			'missing init script renders Not installed');
		eq(f.stateDot.className, 'nssecm-dot is-bad',
			'missing init script uses the bad dot');
		eq(f.summaryText.textContent, 'Not installed',
			'missing init script appears in the narrow summary');
		eq(f.ecm.textContent, 'Not loaded', 'empty module list renders Not loaded');
		eq(f.ecm.className, 'nssecm-status-value nssecm-bad',
			'unloaded modules use the bad class');
		eq(f.conns.textContent, 'Unavailable',
			'unreadable connection count renders Unavailable');
		eq(f.conns.className, 'nssecm-status-value nssecm-muted',
			'unreadable connection count is muted');
		eq(f.traffic.textContent, 'Unavailable',
			'unavailable n2h stats render Unavailable');
		eq(f.traffic.className, 'nssecm-status-value nssecm-muted',
			'unavailable n2h stats are muted');
	}

	{
		const env = setup();
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: false, modules: [], connections: 0 },
			nss: { stats: false }
		}, null);

		eq(f.stateText.textContent, 'Not running',
			'installed but unloaded ECM renders Not running');
		eq(f.stateDot.className, 'nssecm-dot is-bad',
			'not running service uses the bad dot');
		eq(f.ecm.textContent, 'Not loaded', 'not running page shows no modules');
		eq(f.conns.textContent, '0', 'zero connections render as 0');
		eq(f.conns.className, 'nssecm-status-value',
			'zero connections carry no ok/bad class');
	}

	{
		const env = setup();
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		env.instance.applyStatus(null, null);

		eq(f.stateText.textContent, 'Status request failed',
			'null status response reports a request failure');
		eq(f.stateDot.className, 'nssecm-dot is-bad',
			'request failure uses the bad dot');
		eq(f.summaryText.textContent, 'Status request failed',
			'request failure appears in the narrow summary');
		eq(f.ecm.textContent, 'Unavailable', 'failed request leaves ECM cell unavailable');
		eq(f.conns.textContent, 'Unavailable',
			'failed request leaves connection cell unavailable');
		eq(f.traffic.textContent, 'Unavailable',
			'failed request leaves traffic cell unavailable');
		eq(f.diagnostics.textContent, 'Unavailable',
			'failed request leaves diagnostics unavailable');
		eq(f.detailsToggle.hidden, false,
			'failed status request shows the details toggle for diagnosis');
	}

	{
		const env = setup({ engines: { nss: false } });
		env.instance.buildStatus();

		const f = env.instance.statusFields;

		ok(f.traffic == null, 'no traffic field when engine detection says no NSS');

		env.instance.applyStatus({
			init: true,
			ecm: { loaded: true, modules: [ 'ecm' ], connections: 0 }
		}, null);

		eq(f.stateText.textContent, 'Running',
			'applyStatus works when the traffic row is absent');
	}

	/* render integration */

	{
		const env = setup({
			statusResponse: {
				init: true,
				ecm: { loaded: true, modules: [ 'ecm' ], connections: 0 },
				nss: { stats: false }
			}
		});

		const node = await env.instance.render();

		await new Promise(function(resolve) { setImmediate(resolve); });

		eq(node.tagName, 'DIV', 'render returns a wrapper element');
		eq(node.className, 'nssecm-page', 'render wraps the form in the page scope');
		eq(node.children.length, 1, 'page wrapper contains the form map');
		ok(node.children[0] === env.captured.mapNode,
			'page wrapper contains the rendered form map');
		ok(env.document.body.classList.contains('nssecm-page-active'),
			'render marks the body for page-scoped styling');
		eq(env.document.head.children.length, 1,
			'render injects the packaged stylesheet once');
		ok(env.captured.mapNode.children[0] === env.instance.statusCard,
			'render inserts the status card above the form content');
		eq(env.poll.length, 1, 'render registers one status poll');
		eq(env.poll[0].interval, 5, 'status poll runs every 5 seconds');
		eq(env.instance.statusFields.stateText.textContent, 'Running',
			'initial status refresh populates the card');
	}

	/* stylesheet: themes, dark mode, mobile layout, safe areas */

	ok(block(css, '.nssecm-status {').indexOf('--ns-ok: var(--success-color-high, var(--success,') >= 0,
		'status colours prefer bootstrap success variables then Argon success');
	ok(block(css, '.nssecm-status {').indexOf('--ns-bad: var(--error-color-high, var(--danger,') >= 0,
		'status error colours prefer bootstrap error variables then Argon danger');
	ok(block(css, '.nssecm-status {').indexOf('--ns-off: var(--text-color-low, var(--muted-text,') >= 0,
		'status muted colour prefers bootstrap then Argon muted text');
	ok(block(css, '.nssecm-status {').indexOf('--ns-rule: var(--border-color-low, var(--border-color,') >= 0,
		'status rule colour prefers bootstrap then Argon border colour');
	ok(block(css, '.nssecm-status {').indexOf('--ns-focus: var(--primary-color-high, var(--primary,') >= 0,
		'focus colour prefers bootstrap then Argon primary');
	ok(/@media \(prefers-color-scheme: dark\)/.test(css),
		'stylesheet follows the system dark preference automatically');
	ok(/:root\[data-darkmode="true"\] \.nssecm-status/.test(css),
		'stylesheet reacts to luci-theme-bootstrap dark mode attribute');
	ok(/:root\[data-argon-mode="dark"\] \.nssecm-status/.test(css),
		'stylesheet reacts to luci-theme-argon 3.x dark mode attribute');
	ok(/:root:not\(\[data-darkmode="false"\]\):not\(\[data-argon-mode="light"\]\)/.test(css),
		'dark fallback respects explicit light overrides');

	const h3Block = block(css, '.nssecm-status-header > h3 {');

	ok(h3Block.indexOf('padding: 0;') >= 0 &&
	   h3Block.indexOf('background: transparent;') >= 0 &&
	   h3Block.indexOf('width: auto;') >= 0 &&
	   h3Block.indexOf('border-radius: 0;') >= 0,
		'status heading resets Argon global h3 card styling');

	ok(block(css, '.nssecm-warn {').indexOf('color: var(--ns-warn);') >= 0,
		'warning diagnostics use the theme warning colour');
	ok(block(css, '.nssecm-details-toggle {').indexOf('margin-top:') >= 0 &&
	   block(css, '.nssecm-details {').indexOf('max-height:') >= 0,
		'details toggle and raw details block have packaged styling');
	ok(block(css, '.nssecm-details[hidden] {').indexOf('display: none;') >= 0,
		'hidden details block stays hidden');
	ok(block(css, '.nssecm-details-toggle[hidden] {').indexOf('display: none;') >= 0,
		'hidden details toggle overrides button layout styles');
	ok(css.indexOf('.nssecm-page .nssecm-status .nssecm-status-table th,') >= 0 &&
	   css.indexOf('.nssecm-page .nssecm-status .nssecm-status-table td {') >= 0,
		'status table selectors are specific enough for Argon table rules');
	ok(block(css, '.nssecm-page .nssecm-status .nssecm-status-table th,').indexOf('border-top: 0;') >= 0,
		'status cells reset Argon top borders before tr + tr rules');

	ok(block(css, '.nssecm-page {').indexOf('env(safe-area-inset-left') >= 0 &&
	   block(css, '.nssecm-page {').indexOf('env(safe-area-inset-right') >= 0,
		'page wrapper pads left/right safe areas for notched screens');
	ok(block(css, 'body.nssecm-page-active header {').indexOf('env(safe-area-inset-top') >= 0,
		'theme header respects the top safe area while this view is open');
	ok(block(css, '.nssecm-page .nssecm-status .nssecm-status-table {').indexOf('border-top: 1px solid var(--ns-rule);') >= 0,
		'status table top rule aligns with the row separators');
	ok(block(css, '.nssecm-status-header {').indexOf('border-bottom:') < 0,
		'status header does not draw a full-width separator beyond the table insets');

	const mobileStart = css.indexOf('@media (max-width: 600px)');
	const mobile = mobileStart >= 0 ? css.slice(mobileStart) : '';

	ok(mobileStart >= 0, 'stylesheet has a 600px mobile breakpoint');
	ok(mobile.indexOf('.nssecm-status-toggle') >= 0 &&
	   mobile.indexOf('display: inline-flex;') >= 0,
		'mobile breakpoint reveals the status header toggle');
	ok(mobile.indexOf('.nssecm-page .cbi-value {') >= 0 &&
	   mobile.indexOf('flex-direction: column;') >= 0,
		'mobile form rows become single-column');
	ok(mobile.indexOf('width: 100% !important;') >= 0,
		'mobile controls override Argon button width !important');
	ok(mobile.indexOf('body.nssecm-page-active .cbi-page-actions') >= 0 &&
	   block(mobile, 'body.nssecm-page-active .cbi-page-actions {').indexOf('flex-direction: column;') >= 0,
		'page action buttons become a single column on mobile');
	ok(block(mobile, 'body.nssecm-page-active .cbi-page-actions {').indexOf('margin: 0 0 0.5rem;') >= 0,
		'mobile page actions reset bootstrap negative horizontal margins');
	ok(block(mobile, 'body.nssecm-page-active .cbi-page-actions {').indexOf('safe-area-inset-bottom') >= 0,
		'mobile page actions pad the bottom safe area');
	ok(block(mobile, 'body.nssecm-page-active #modal_overlay {').indexOf('align-items: flex-end;') >= 0,
		'mobile modal overlay anchors dialogs to the bottom');
	ok(block(mobile, 'body.nssecm-page-active #modal_overlay > .modal {').indexOf('border-radius: 1rem 1rem 0 0 !important;') >= 0,
		'mobile dialogs become bottom sheets with top-only rounded corners');
	ok(block(mobile, 'body.nssecm-page-active #modal_overlay > .modal {').indexOf('max-height: 85dvh;') >= 0,
		'bottom sheet is height-limited with dvh fallback');
	ok(block(mobile, 'body.nssecm-page-active #modal_overlay > .modal {').indexOf('safe-area-inset-bottom') >= 0,
		'bottom sheet pads the bottom safe area');
	eq((css.match(/padding:\s*[^;]*(?:calc|env|max|min|var)\(/g) || []).length, 0,
		'complex padding values use longhands (csstidy 1.3 mangles functions in shorthand)');

	ok((css.match(/{/g) || []).length === (css.match(/}/g) || []).length,
		'stylesheet braces are balanced');

	/* translations */

	const pot = read('po/templates/nssecm.pot');
	const po = read('po/zh_Hans/nssecm.po');

	ok(pot.indexOf('Refreshed every 5 seconds.') < 0,
		'POT no longer contains the removed refresh footer string');
	ok(po.indexOf('Refreshed every 5 seconds.') < 0 &&
	   po.indexOf('每 5 秒自动刷新。') < 0,
		'zh_Hans catalog no longer contains the removed refresh footer string');
	eq(countMsgids(pot), 45, 'POT has 45 entries after adding diagnostics and details strings');
	eq(countMsgids(po), 45, 'zh_Hans catalog has 45 entries after adding diagnostics and details strings');
	ok(!/^msgid ".+"\nmsgstr ""$/m.test(po),
		'zh_Hans translates every catalog entry');

	summary('view');
};

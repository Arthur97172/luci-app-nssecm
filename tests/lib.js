'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.env.NSSECM_ROOT
	? path.resolve(process.env.NSSECM_ROOT)
	: path.resolve(__dirname, '..');

let checks = 0;
let failures = 0;

function ok(cond, label, detail) {
	checks++;

	if (!cond) {
		failures++;
		console.log('FAIL  ' + label);
		if (detail)
			console.log('      ' + String(detail).replace(/\n/g, '\n      '));
	}
}

function eq(actual, expected, label) {
	const a = JSON.stringify(actual);
	const e = JSON.stringify(expected);

	ok(a === e, label, a === e ? null : 'got:  ' + a + '\nwant: ' + e);
}

function summary(name) {
	const c = checks;
	const f = failures;

	console.log((f ? 'FAILED' : 'ok') + '  ' + name +
		' (' + c + ' checks, ' + f + ' failures)');

	checks = 0;
	failures = 0;

	if (f)
		process.exitCode = 1;

	return f === 0;
}

function read(rel) {
	return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function exists(rel) {
	return fs.existsSync(path.join(ROOT, rel));
}

module.exports = { ROOT, ok, eq, summary, read, exists };

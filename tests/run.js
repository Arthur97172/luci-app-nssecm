'use strict';

const path = require('path');

const suites = [
	'backend.test.js',
	'package.test.js',
	'overview.test.js',
	'view.test.js'
];

(async function() {
	for (const suite of suites)
		await require(path.join(__dirname, suite))();
})().catch(function(err) {
	console.error(err);
	process.exitCode = 1;
});

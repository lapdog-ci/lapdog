#!/usr/bin/env node
import("../dist/remote-helper-main.js")
	.then(({ main }) => main())
	.catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});

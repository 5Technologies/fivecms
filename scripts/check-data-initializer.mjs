#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const initializer = fileURLToPath(new URL("./initialize-data.mjs", import.meta.url));
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-data-init-"));
const source = path.join(workspace, "image");
const target = path.join(workspace, "volume");

function write(root, relativePath, contents) {
	const file = path.join(root, relativePath);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, contents);
}

function runInitializer() {
	const result = spawnSync(process.execPath, [initializer, source, target], {
		encoding: "utf8",
	});
	assert.equal(result.status, 0, result.stderr || result.stdout);
}

try {
	write(source, "content/page.md", "image home");
	write(source, "content/about/page.md", "image about");
	write(source, "nav/header.yaml", "image navigation");
	write(source, "locales/en.po", "image english");
	write(source, "locales/fr.po", "image french");
	write(source, "README.md", "image data readme");
	write(target, "content/page.md", "custom home");
	write(target, "locales/fr.po", "custom french");

	runInitializer();

	assert.equal(fs.readFileSync(path.join(target, "content/page.md"), "utf8"), "custom home");
	assert.equal(fs.readFileSync(path.join(target, "content/about/page.md"), "utf8"), "image about");
	assert.equal(fs.readFileSync(path.join(target, "nav/header.yaml"), "utf8"), "image navigation");
	assert.equal(fs.readFileSync(path.join(target, "locales/en.po"), "utf8"), "image english");
	assert.equal(fs.readFileSync(path.join(target, "locales/fr.po"), "utf8"), "custom french");
	assert.equal(fs.readFileSync(path.join(target, "README.md"), "utf8"), "image data readme");
	assert.ok(fs.existsSync(path.join(target, ".fivecms-data-initialized")));

	write(target, "nav/header.yaml", "custom navigation");
	write(source, "nav/header.yaml", "new image navigation");
	fs.rmSync(path.join(target, "content/about/page.md"));
	runInitializer();

	assert.equal(fs.readFileSync(path.join(target, "nav/header.yaml"), "utf8"), "custom navigation");
	assert.equal(fs.existsSync(path.join(target, "content/about/page.md")), false);
	assert.equal(fs.readFileSync(path.join(target, "locales/fr.po"), "utf8"), "custom french");
	console.log("Data initializer regression checks passed");
} finally {
	fs.rmSync(workspace, { recursive: true, force: true });
}

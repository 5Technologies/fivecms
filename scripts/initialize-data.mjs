#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.length !== 2) {
	throw new Error("Usage: initialize-data.mjs <image-data-root> <volume-data-root>");
}

const sourceRoot = path.resolve(args[0]);
const targetRoot = path.resolve(args[1]);
const marker = path.join(targetRoot, ".fivecms-data-initialized");
const nodeUid = 1000;
const nodeGid = 1000;
const canChown = typeof process.getuid === "function" && process.getuid() === 0;
const createdFiles = [];
const directories = new Set();

if (sourceRoot === targetRoot) {
	throw new Error("The image data root and volume data root must be different");
}

if (fs.existsSync(marker)) {
	console.log(`Data root already initialized: ${targetRoot}`);
} else {
	const sourceStat = fs.lstatSync(sourceRoot);
	if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) {
		throw new Error(`Image data root is not a directory: ${sourceRoot}`);
	}

	function copyMissing(source, target) {
		const sourceEntry = fs.lstatSync(source);
		if (sourceEntry.isSymbolicLink()) {
			throw new Error(`Refusing to seed a symbolic link: ${source}`);
		}

		if (sourceEntry.isDirectory()) {
			if (fs.existsSync(target)) {
				const targetEntry = fs.lstatSync(target);
				if (targetEntry.isSymbolicLink() || !targetEntry.isDirectory()) {
					throw new Error(`Data target is not a directory: ${target}`);
				}
			} else {
				fs.mkdirSync(target, { recursive: true });
			}
			directories.add(target);
			for (const entry of fs.readdirSync(source)) {
				copyMissing(path.join(source, entry), path.join(target, entry));
			}
			return;
		}

		if (!sourceEntry.isFile()) {
			throw new Error(`Unsupported data entry: ${source}`);
		}
		if (fs.existsSync(target)) {
			if (fs.lstatSync(target).isSymbolicLink()) {
				throw new Error(`Refusing to replace a symbolic link: ${target}`);
			}
			return;
		}

		fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
		fs.chmodSync(target, sourceEntry.mode);
		createdFiles.push(target);
	}

	fs.mkdirSync(targetRoot, { recursive: true });
	copyMissing(sourceRoot, targetRoot);

	if (canChown) {
		for (const directory of directories) fs.chownSync(directory, nodeUid, nodeGid);
		for (const file of createdFiles) fs.chownSync(file, nodeUid, nodeGid);
	}

	fs.writeFileSync(marker, "fivecms data root initialized\n", { flag: "wx" });
	if (canChown) fs.chownSync(marker, nodeUid, nodeGid);
	console.log(`Seeded missing image data into ${targetRoot}`);
}

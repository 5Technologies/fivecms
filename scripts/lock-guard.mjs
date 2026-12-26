#!/usr/bin/env node
// Lock guard for the emphasis-markers chain (TK-85 contract, TK-94/TK-95
// manifests, wired by TK-96). Fails the pipeline when any active byte-frozen
// lock of scripts/emphasis-lock-manifest.json drifts.
//
// Extraction rule (proven by Thomas/Guy on the spec branch, implemented here
// verbatim): each @coherence block spans its scenario tag line through the
// last line of its last step inclusive; block lines are joined verbatim with
// "\n" and hashed with no trailing newline. Whole files are hashed as-is.
//
// Arming: manifest entries with active=false are skipped (with a PENDING
// report) until the merge that brings the spec cluster flips their flag to
// true. The presence of the emphasis step definitions without an armed
// manifest is a hard failure: it means the cluster merged and the manifest
// was never armed.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sha256(text) {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function sha256File(relativePath) {
	return createHash("sha256")
		.update(readFileSync(path.join(repoRoot, relativePath)))
		.digest("hex");
}

// Returns one block per @coherence scenario of the file: the array of verbatim
// lines from the tag line through the last line of the last step.
function extractCoherenceBlocks(fileLines) {
	const blocks = [];
	for (let i = 0; i < fileLines.length; i++) {
		const tag = fileLines[i].trim();
		const next = fileLines[i + 1]?.trim() ?? "";
		if (!tag.startsWith("@") || !tag.includes("@coherence") || !next.startsWith("Scenario")) {
			continue;
		}
		let inDocString = false;
		let end = fileLines.length;
		for (let j = i + 1; j < fileLines.length; j++) {
			const line = fileLines[j].trim();
			if (line.startsWith('"""')) {
				inDocString = !inDocString;
				continue;
			}
			if (!inDocString && (line === "" || line.startsWith("@"))) {
				end = j;
				break;
			}
		}
		if (inDocString) {
			throw new Error(
				`unterminated doc string inside the @coherence scenario starting at line ${i + 1}`,
			);
		}
		while (end > i + 1 && fileLines[end - 1].trim() === "") {
			end--;
		}
		blocks.push(fileLines.slice(i, end));
	}
	return blocks;
}

const failures = [];
const lines = [];

function report(status, label, detail) {
	lines.push(`${status.padEnd(8)} ${label}${detail ? ` — ${detail}` : ""}`);
}

const manifestPath = path.join(repoRoot, "scripts", "emphasis-lock-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

// 1. @coherence scenario blocks (active from day one: they are already
// byte-identical on staging and on the spec branch).
const blockFile = manifest.coherenceBlocks.file;
const blockPath = path.join(repoRoot, blockFile);
if (!existsSync(blockPath)) {
	failures.push(`missing file ${blockFile} required for the @coherence block guards`);
} else {
	const blocks = extractCoherenceBlocks(readFileSync(blockPath, "utf8").split("\n"));
	if (blocks.length !== manifest.coherenceBlocks.expectedCount) {
		failures.push(
			`found ${blocks.length} @coherence scenario blocks in ${blockFile}, expected ${manifest.coherenceBlocks.expectedCount}`,
		);
	}
	manifest.coherenceBlocks.blocks.forEach((entry, index) => {
		const block = blocks[index];
		if (!block) {
			failures.push(`${entry.label}: block #${index + 1} not found in ${blockFile}`);
			return;
		}
		const actual = sha256(block.join("\n"));
		if (actual !== entry.sha256) {
			failures.push(`${entry.label}: sha256 ${actual}, expected ${entry.sha256}`);
			report("FAIL", entry.label, actual);
		} else {
			report("PASS", entry.label);
		}
	});
}

// 2. Whole-file locks, armed progressively per manifest flags.
const clusterMarker = "features/step_definitions/content-translations.emphasis.steps.ts";
const markersGuardMarker = "features/markers-guard.feature";
const presentButNotArmedMarkers = new Set([clusterMarker, markersGuardMarker]);

if (
	existsSync(path.join(repoRoot, markersGuardMarker)) &&
	!manifest.files.some((entry) => entry.path === markersGuardMarker)
) {
	failures.push(
		`${markersGuardMarker} exists on this checkout but has no lock entry: ` +
			"the markers-guard spec merged without arming scripts/emphasis-lock-manifest.json",
	);
	report("FAIL", markersGuardMarker, "present but not armed");
}

for (const entry of manifest.files) {
	if (!entry.active) {
		if (presentButNotArmedMarkers.has(entry.path) && existsSync(path.join(repoRoot, entry.path))) {
			failures.push(
				`${entry.path} exists on this checkout but its lock entry is still active=false: ` +
					"the spec cluster merged without arming scripts/emphasis-lock-manifest.json",
			);
			report("FAIL", entry.path, "present but not armed");
		} else {
			report(
				"PENDING",
				entry.path,
				existsSync(path.join(repoRoot, entry.path))
					? "awaiting its arming merge"
					: "not on this branch yet",
			);
		}
		continue;
	}
	if (!existsSync(path.join(repoRoot, entry.path))) {
		failures.push(`${entry.path}: armed lock but the file is missing`);
		report("FAIL", entry.path, "missing file");
		continue;
	}
	const actual = sha256File(entry.path);
	if (actual !== entry.sha256) {
		failures.push(`${entry.path}: sha256 ${actual}, expected ${entry.sha256}`);
		report("FAIL", entry.path, actual);
	} else {
		report("PASS", entry.path);
	}
}

console.log(`Emphasis chain lock manifest @ ${manifest.manifestHead.slice(0, 7)}`);
console.log(lines.join("\n"));

if (failures.length > 0) {
	console.error(`\nlock-guard: ${failures.length} drift(s) detected:`);
	for (const failure of failures) {
		console.error(` - ${failure}`);
	}
	process.exit(1);
}
console.log("\nlock-guard: all active locks hold.");

#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const dataRoot = process.env.FIVECMS_DATA_ROOT ?? "/app/dist/data";
const requiredFiles = [
	"content/page.md",
	"content/about/page.md",
	"nav/header.yaml",
	"locales/en.po",
	".fivecms-data-initialized",
];

for (const relativePath of requiredFiles) {
	const file = path.join(dataRoot, relativePath);
	if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
		throw new Error(`Missing runtime data file: ${relativePath}`);
	}
}

const response = await fetch("http://127.0.0.1:4000/graphql", {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({
		query: '{ contents { path } nav(name: "header") { slug } }',
	}),
});
if (!response.ok) {
	throw new Error(`Data-tree GraphQL query failed: ${response.status}`);
}
const body = await response.json();
if (body.errors?.length > 0) {
	throw new Error(`Data-tree GraphQL query returned errors: ${JSON.stringify(body.errors)}`);
}
const contentPaths = body.data?.contents?.map((content) => content.path) ?? [];
if (!contentPaths.includes("page.md") || !contentPaths.includes("about/page.md")) {
	throw new Error(
		`Content was not read from the persisted data tree: ${JSON.stringify(contentPaths)}`,
	);
}
if (!Array.isArray(body.data?.nav) || body.data.nav.length === 0) {
	throw new Error("Navigation was not read from the persisted data tree");
}

console.log(`Data-tree smoke passed for content, nav, and locales at ${dataRoot}`);

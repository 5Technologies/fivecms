#!/usr/bin/env node

const baseUrl = process.argv[2] ?? "http://127.0.0.1:4000";
const paths = ["/", "/graphql"];
const query = "{ __typename }";

for (const path of paths) {
	const url = new URL(path, baseUrl);
	const htmlResponse = await fetch(url, { headers: { accept: "text/html" } });
	const htmlType = htmlResponse.headers.get("content-type") ?? "";
	if (htmlResponse.status !== 200 || !htmlType.includes("text/html")) {
		throw new Error(`${path} did not return Apollo HTML: ${htmlResponse.status} ${htmlType}`);
	}
	const html = await htmlResponse.text();
	if (!html.toLowerCase().includes("apollo")) {
		throw new Error(`${path} returned HTML without Apollo landing-page content`);
	}

	const graphResponse = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ query }),
	});
	if (!graphResponse.ok) {
		throw new Error(`${path} rejected a JSON GraphQL query: ${graphResponse.status}`);
	}
	const graphBody = await graphResponse.json();
	if (graphBody?.data?.__typename !== "Query") {
		throw new Error(`${path} returned an unexpected GraphQL response`);
	}

	const csrfResponse = await fetch(url);
	if (csrfResponse.status !== 400) {
		throw new Error(`${path} did not reject a default curl-style GET with CSRF 400`);
	}
}

console.log(`Runtime smoke passed for ${paths.join(" and ")} at ${baseUrl}`);

/**
 * cucumber-js step definitions for features/content-markdown-markers.feature
 * (TK-123/TK-127: executable specification of the additive Markdown projection).
 *
 * Seam: an in-process ApolloServer over the real typeDefs/resolvers, with a
 * throwaway content + locales root per scenario behind CONTENT_PATH. The flat
 * query deliberately omits markdownText so the existing flat contract remains
 * executable today. The projection query requests markdownText and marks; it
 * is red on the missing additive field until implementation lands.
 *
 * Standalone run (do not add a profile to the byte-frozen cucumber.json):
 * node --import tsx node_modules/@cucumber/cucumber/bin/cucumber.js features/content-markdown-markers.feature --import features/step_definitions/content-markdown-markers.steps.ts --strict
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { After, AfterAll, Before, Given, Then, When } from "@cucumber/cucumber";
import type { DataTable } from "@cucumber/cucumber";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../src/lib/utils/getContents.js";
import { PoFile } from "../../src/lib/utils/poFile.js";

process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../../src/graphql/schemas.js");
const { resolvers } = await import("../../src/graphql/resolvers.js");

let fixtureContentRoot: string | null = null;

Object.defineProperty(getContentsClass, "CONTENT_PATH", {
	get(): string {
		if (fixtureContentRoot === null) {
			throw new Error("BDD fixture missing: no scenario workspace is active.");
		}
		return fixtureContentRoot;
	},
	configurable: true,
});

type PendingTranslation = { msgid: string; msgstr: string };

type Fixture = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	pending: Map<string, PendingTranslation[]>;
};

let fixture: Fixture | null = null;

function activeFixture(): Fixture {
	if (fixture === null) throw new Error("No scenario fixture is active.");
	return fixture;
}

const tempRoots: string[] = [];

Before(() => {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-bdd-markers-")));
	tempRoots.push(root);
	fixture = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		pending: new Map(),
	};
	fs.mkdirSync(fixture.contentRoot, { recursive: true });
	fs.mkdirSync(fixture.localesRoot, { recursive: true });
	fixtureContentRoot = fixture.contentRoot;
});

After(() => {
	if (fixture !== null) fs.rmSync(fixture.root, { recursive: true, force: true });
	fixture = null;
	fixtureContentRoot = null;
});

AfterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

function writePageFile(pageName: string, body: string): void {
	const active = activeFixture();
	const file = path.join(active.contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	const markdown = `---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${body.trim()}\n`;
	fs.writeFileSync(file, markdown, "utf-8");
}

Given(/^a page "([^"]+)" is declared as:$/, (pageName: string, body: string) => {
	writePageFile(pageName, body);
});

function localeFile(pageName: string, locale: string): string {
	return path.join(activeFixture().localesRoot, pageName, `${locale}.po`);
}

Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" contains translation "([^"]*)" for key "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		const key = `${pageName}/${locale}`;
		const entries = activeFixture().pending.get(key) ?? [];
		entries.push({ msgid, msgstr });
		activeFixture().pending.set(key, entries);
	},
);

function flushLocaleFiles(): void {
	const active = activeFixture();
	for (const [key, entries] of active.pending) {
		const separator = key.lastIndexOf("/");
		const pageName = key.slice(0, separator);
		const locale = key.slice(separator + 1);
		const file = localeFile(pageName, locale);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, PoFile.serialize({ headerComments: [], entries }), "utf-8");
	}
	active.pending.clear();
}

const server = new ApolloServer({ typeDefs, resolvers });
await server.start();

AfterAll(async () => {
	await server.stop();
});

const FLAT_QUERY = /* GraphQL */ `
	query SectionElements($path: String!, $locale: SiteLocale) {
		content(path: $path, locale: $locale) {
			path
			sections {
				ComponentName
				rawSection
				elements {
					... on FiveHeadingElement {
						heading {
							level
							text
						}
					}
					... on FiveParagraphElement {
						paragraph
					}
					... on FiveListItemElement {
						listItem {
							listKind
							position
							text
							nestedItems {
								listItem {
									listKind
									position
									text
								}
							}
						}
					}
				}
			}
		}
	}
`;

const MARKDOWN_QUERY = /* GraphQL */ `
	query SectionMarkdown($path: String!, $locale: SiteLocale) {
		content(path: $path, locale: $locale) {
			path
			sections {
				ComponentName
				rawSection
				elements {
					... on FiveHeadingElement {
						heading {
							level
							text
							markdownText
							marks {
								style
								start
								end
							}
						}
					}
					... on FiveParagraphElement {
						paragraph
						markdownText
						marks {
							style
							start
							end
						}
					}
					... on FiveListItemElement {
						listItem {
							listKind
							position
							text
							markdownText
							marks {
								style
								start
								end
							}
							nestedItems {
								listItem {
									listKind
									position
									text
									markdownText
									marks {
										style
										start
										end
									}
								}
							}
						}
					}
				}
			}
		}
	}
`;

type MarkDTO = { style: string; start: number; end: number };
type HeadingDTO = {
	heading: { level: number; text: string; markdownText?: string; marks?: MarkDTO[] };
};
type ParagraphDTO = { paragraph: string; markdownText?: string; marks?: MarkDTO[] };
type ListItemDTO = {
	listKind: string;
	position: number;
	text: string;
	markdownText?: string;
	marks?: MarkDTO[];
	nestedItems?: { listItem: ListItemDTO }[] | null;
};
type ListItemElementDTO = { listItem: ListItemDTO };
type ElementDTO = HeadingDTO | ParagraphDTO | ListItemElementDTO;
type SectionDTO = { ComponentName: string; rawSection: string | null; elements: ElementDTO[] };
type ContentDTO = { path: string; sections: SectionDTO[] };

type LastQuery = {
	pageName: string;
	sectionName: string;
	errors: readonly string[];
	content: ContentDTO | null;
};

let lastQuery: LastQuery | null = null;

async function execute(
	query: string,
	sectionName: string,
	pageName: string,
	locale?: string,
): Promise<void> {
	flushLocaleFiles();
	const variables: { path: string; locale?: string } = { path: pageName };
	if (locale !== undefined) variables.locale = locale;
	const response = await server.executeOperation(
		{ query, variables },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	const result = response.body.singleResult;
	lastQuery = {
		pageName,
		sectionName,
		errors: (result.errors ?? []).map((error) => error.message),
		content: (result.data as { content?: ContentDTO } | undefined)?.content ?? null,
	};
}

When(
	/^the elements of the "([^"]+)" section of the page "([^"]+)" are queried$/,
	async (sectionName: string, pageName: string) => {
		await execute(FLAT_QUERY, sectionName, pageName);
	},
);

When(
	/^the markdown projection of the "([^"]+)" section of the page "([^"]+)" is queried$/,
	async (sectionName: string, pageName: string) => {
		await execute(MARKDOWN_QUERY, sectionName, pageName);
	},
);

When(
	/^the markdown projection of the "([^"]+)" section of the page "([^"]+)" is queried in the locale "([^"]+)"$/,
	async (sectionName: string, pageName: string, locale: string) => {
		await execute(MARKDOWN_QUERY, sectionName, pageName, locale);
	},
);

function requireLastQuery(): LastQuery {
	if (lastQuery === null) throw new Error("No content query has been executed yet.");
	return lastQuery;
}

function sectionNamed(name: string): SectionDTO {
	const query = requireLastQuery();
	if (query.content === null) {
		throw new Error(`The content query failed: ${query.errors.join("; ") || "no content served"}`);
	}
	const section = query.content.sections.find((candidate) => candidate.ComponentName === name);
	if (section === undefined) {
		throw new Error(
			`No section named "${name}" is served; sections: ${
				query.content.sections.map((candidate) => `"${candidate.ComponentName}"`).join(", ") || "none"
			}.`,
		);
	}
	return section;
}

function currentSection(): SectionDTO {
	return sectionNamed(requireLastQuery().sectionName);
}

type ServedElement = {
	kind: "heading" | "paragraph" | "listItem";
	level?: number;
	listKind?: string;
	position?: number;
	flatText: string;
	markdownText?: string;
	marks?: MarkDTO[];
	nested: ServedElement[];
};

function toServedElement(element: ElementDTO): ServedElement {
	if ("heading" in element) {
		return {
			kind: "heading",
			level: element.heading.level,
			flatText: element.heading.text,
			markdownText: element.heading.markdownText,
			marks: element.heading.marks,
			nested: [],
		};
	}
	if ("paragraph" in element) {
		return {
			kind: "paragraph",
			flatText: element.paragraph,
			markdownText: element.markdownText,
			marks: element.marks,
			nested: [],
		};
	}
	const item = element.listItem;
	return {
		kind: "listItem",
		listKind: item.listKind,
		position: item.position,
		flatText: item.text,
		markdownText: item.markdownText,
		marks: item.marks,
		nested: (item.nestedItems ?? []).map((nested) => toServedElement(nested)),
	};
}

function servedElementsOf(section: SectionDTO): ServedElement[] {
	return section.elements.map(toServedElement);
}

function servedListItemsOf(section: SectionDTO): ServedElement[] {
	return servedElementsOf(section).filter((element) => element.kind === "listItem");
}

function flattenListItems(items: ServedElement[]): ServedElement[] {
	return items.flatMap((item) => [item, ...flattenListItems(item.nested)]);
}

function markdownTextOf(element: ServedElement): string {
	if (typeof element.markdownText !== "string") {
		throw new Error(
			`The ${element.kind} element ${JSON.stringify(element.flatText)} does not serve markdownText; ` +
				"the additive projection is not implemented.",
		);
	}
	return element.markdownText;
}

function describeServed(section: SectionDTO): string {
	return servedElementsOf(section)
		.map((element) => {
			const level = element.level === undefined ? "" : ` level ${element.level}`;
			const list = element.listKind === undefined ? "" : ` ${element.listKind} ${element.position}`;
			return `${element.kind}${level}${list} flat=${JSON.stringify(element.flatText)} markdown=${JSON.stringify(element.markdownText)}`;
		})
		.join("; ");
}

function assertProjection(
	element: ServedElement | undefined,
	flat: string,
	markdown: string,
	description: string,
): void {
	if (element === undefined) {
		throw new Error(`Missing ${description}; served elements do not match the scenario.`);
	}
	if (element.flatText !== flat) {
		throw new Error(
			`${description} has flat text ${JSON.stringify(element.flatText)}, expected ${JSON.stringify(flat)}.`,
		);
	}
	const actualMarkdown = markdownTextOf(element);
	if (actualMarkdown !== markdown) {
		throw new Error(
			`${description} has markdownText ${JSON.stringify(actualMarkdown)}, expected ${JSON.stringify(markdown)}.`,
		);
	}
}

Then(/^the elements and their markdown projections are, in order:$/, (dataTable: DataTable) => {
	const section = currentSection();
	const rows = dataTable.hashes();
	const served = servedElementsOf(section);
	if (served.length !== rows.length) {
		throw new Error(
			`The "${section.ComponentName}" section serves ${served.length} element(s), ` +
				`the scenario declares ${rows.length}; served: ${describeServed(section)}`,
		);
	}
	rows.forEach((row, index) => {
		const element = served[index];
		if (row.type.startsWith("heading level ")) {
			const match = /^heading level ([1-6])$/.exec(row.type);
			if (match === null || element?.kind !== "heading" || element.level !== Number(match[1])) {
				throw new Error(`Element ${index + 1} is not the declared heading; served: ${describeServed(section)}`);
			}
			assertProjection(element, row.flat, row.markdown, `Element ${index + 1}`);
			return;
		}
		if (row.type === "paragraph" || row.type === "list item") {
			const kind = row.type === "paragraph" ? "paragraph" : "listItem";
			if (element?.kind !== kind) {
				throw new Error(`Element ${index + 1} is not a ${row.type}; served: ${describeServed(section)}`);
			}
			assertProjection(element, row.flat, row.markdown, `Element ${index + 1}`);
			return;
		}
		throw new Error(`Unknown element type "${row.type}" in the elements table.`);
	});
});

Then(/^the elements are, in order:$/, (dataTable: DataTable) => {
	const section = currentSection();
	const rows = dataTable.hashes();
	const served = servedElementsOf(section);
	if (served.length !== rows.length) {
		throw new Error(
			`The "${section.ComponentName}" section serves ${served.length} element(s), ` +
				`the scenario declares ${rows.length}; served: ${describeServed(section)}`,
		);
	}
	rows.forEach((row, index) => {
		const element = served[index];
		if (row.type === "heading") {
			const match = /^level ([1-6]) "(.*)"$/.exec(row.content);
			if (
				match === null ||
				element?.kind !== "heading" ||
				element.level !== Number(match[1]) ||
				element.flatText !== match[2]
			) {
				throw new Error(`Element ${index + 1} does not match the flat heading expectation.`);
			}
			return;
		}
		if (row.type === "paragraph" && element?.kind === "paragraph" && element.flatText === row.content) return;
		if (row.type === "list item" && element?.kind === "listItem" && element.flatText === row.content) return;
		throw new Error(`Element ${index + 1} does not match the flat expectation ${JSON.stringify(row.content)}.`);
	});
});

const ORDINALS: ReadonlyMap<string, number> = new Map([
	["first", 0],
	["second", 1],
	["third", 2],
	["fourth", 3],
]);

Then(/^the (first|second|third|fourth) list item reads "([^"]+)"$/, (ordinal: string, expected: string) => {
	const index = ORDINALS.get(ordinal);
	if (index === undefined) throw new Error(`Unknown ordinal "${ordinal}".`);
	const items = servedListItemsOf(currentSection());
	const item = items[index];
	if (item === undefined || item.flatText !== expected) {
		throw new Error(`The ${ordinal} list item does not read ${JSON.stringify(expected)}.`);
	}
});

Then(
	/^the first list item projection has flat text "([^"]+)" and markdown text "([^"]+)"$/,
	(flat: string, markdown: string) => {
		assertProjection(servedListItemsOf(currentSection())[0], flat, markdown, "The first list item");
	},
);

Then(/^the first list item projection has flat text "([^"]+)"$/, (flat: string) => {
	const item = servedListItemsOf(currentSection())[0];
	if (item === undefined || item.flatText !== flat) {
		throw new Error(`The first list item does not have flat text ${JSON.stringify(flat)}.`);
	}
});

Then(/^the first list item projection carries no inline marks$/, () => {
	const item = servedListItemsOf(currentSection())[0];
	if (item === undefined || !Array.isArray(item.marks) || item.marks.length !== 0) {
		throw new Error("The first list item does not carry an empty marks projection.");
	}
});

Then(/^the items come back as part of an (unordered|ordered) list$/, (kind: string) => {
	const expected = kind === "ordered" ? "ORDERED" : "UNORDERED";
	const items = servedListItemsOf(currentSection());
	if (items.length === 0 || items.some((item) => item.listKind !== expected)) {
		throw new Error(`Expected an ${kind} list; served list kinds: ${JSON.stringify(items.map((item) => item.listKind))}`);
	}
});

Then(
	/^the nested projections of the list item "([^"]+)" are:$/,
	(itemFlatText: string, dataTable: DataTable) => {
		const item = servedListItemsOf(currentSection()).find((candidate) => candidate.flatText === itemFlatText);
		if (item === undefined) {
			throw new Error(`No top-level list item has flat text ${JSON.stringify(itemFlatText)}.`);
		}
		const rows = dataTable.hashes();
		if (item.nested.length !== rows.length) {
			throw new Error(`Expected ${rows.length} nested item(s), served ${item.nested.length}.`);
		}
		rows.forEach((row, index) => {
			assertProjection(item.nested[index], row.flat, row.markdown, `Nested item ${index + 1}`);
		});
	},
);

Then(
	/^no nested item is served as a top-level item of the "([^"]+)" section$/,
	(sectionName: string) => {
		const items = servedListItemsOf(sectionNamed(sectionName));
		const topLevel = items.map((item) => item.flatText);
		const nested = flattenListItems(items).flatMap((item) => item.nested.map((nestedItem) => nestedItem.flatText));
		const leaked = nested.filter((text) => topLevel.includes(text));
		if (leaked.length > 0) throw new Error(`Nested item text served as a top-level item: ${JSON.stringify(leaked)}`);
	},
);

Then(/^the heading projection has flat text "([^"]+)" and markdown text "([^"]+)"$/, (flat: string, markdown: string) => {
	const heading = servedElementsOf(currentSection()).find((element) => element.kind === "heading");
	assertProjection(heading, flat, markdown, "The heading projection");
});

Then(
	/^the paragraph projection has flat text "([^"]+)" and markdown text "([^"]+)"$/,
	(flat: string, markdown: string) => {
		const paragraph = servedElementsOf(currentSection()).find((element) => element.kind === "paragraph");
		assertProjection(paragraph, flat, markdown, "The paragraph projection");
	},
);

Then(/^the paragraph projection carries no inline marks$/, () => {
	const paragraph = servedElementsOf(currentSection()).find((element) => element.kind === "paragraph");
	if (paragraph === undefined || !Array.isArray(paragraph.marks) || paragraph.marks.length !== 0) {
		throw new Error("The paragraph projection does not carry an empty marks projection.");
	}
});

Then(/^the paragraph projection marks "([^"]+)" as emphasis$/, (phrase: string) => {
	const paragraph = servedElementsOf(currentSection()).find((element) => element.kind === "paragraph");
	if (paragraph === undefined || !Array.isArray(paragraph.marks)) {
		throw new Error("The paragraph projection does not serve marks.");
	}
	const chars = Array.from(paragraph.flatText);
	const emphasized = paragraph.marks
		.filter((mark) => mark.style === "emphasis")
		.map((mark) => chars.slice(mark.start, mark.end).join(""));
	if (emphasized.length !== 1 || emphasized[0] !== phrase) {
		throw new Error(`Expected emphasis on ${JSON.stringify(phrase)}, served ${JSON.stringify(emphasized)}.`);
	}
});

const BULLET_RE = /^\s*(?:[*+-]\s+|\d+\.\s+)/;

Then(
	/^no list item text of the "([^"]+)" section carries a bullet marker$/,
	(sectionName: string) => {
		const items = flattenListItems(servedListItemsOf(sectionNamed(sectionName)));
		const leaked = items.map((item) => item.flatText).filter((text) => BULLET_RE.test(text));
		if (leaked.length > 0) throw new Error(`A flat list item carries a bullet marker: ${JSON.stringify(leaked)}`);
	},
);

Then(
	/^no list item markdown projection of the "([^"]+)" section carries a bullet marker$/,
	(sectionName: string) => {
		const items = flattenListItems(servedListItemsOf(sectionNamed(sectionName)));
		const leaked = items.map((item) => markdownTextOf(item)).filter((text) => BULLET_RE.test(text));
		if (leaked.length > 0) throw new Error(`A Markdown list item carries a bullet marker: ${JSON.stringify(leaked)}`);
	},
);

Then(
	/^the first list item markdown projection is:$/,
	(expected: string) => {
		const item = servedListItemsOf(currentSection())[0];
		if (item === undefined) throw new Error("The section serves no first list item.");
		const actual = markdownTextOf(item);
		if (actual !== expected) {
			throw new Error(`The first list item markdownText is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}.`);
		}
	},
);

const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/;

Then(
	/^the markdown projections of the "([^"]+)" section carry no HTML tag$/,
	(sectionName: string) => {
		const elements = servedElementsOf(sectionNamed(sectionName));
		const all = flattenListItems(elements.filter((element) => element.kind === "listItem"));
		const markdownElements = [...elements.filter((element) => element.kind !== "listItem"), ...all];
		const leaked = markdownElements.map((element) => markdownTextOf(element)).filter((text) => HTML_TAG_RE.test(text));
		if (leaked.length > 0) throw new Error(`A Markdown projection carries an HTML tag: ${JSON.stringify(leaked)}`);
	},
);

Then(
	/^the raw section of the "([^"]+)" section still carries the authored line "([^"]+)"$/,
	(sectionName: string, line: string) => {
		const section = sectionNamed(sectionName);
		if (section.rawSection === null || !section.rawSection.includes(line)) {
			throw new Error(`The raw section does not carry ${JSON.stringify(line)}: ${JSON.stringify(section.rawSection)}`);
		}
	},
);

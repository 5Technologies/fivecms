import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

/**
 * Integration test for the `npm run dev` entrypoint (TK-32/TK-33).
 *
 * The original RED version spawned the hardcoded pre-fix command
 * `node src/index.ts`: Node's native type stripping does NOT remap `.js`
 * import specifiers to sibling `.ts` files, so
 * `import { startGraphqlServer } from "./graphql/server.js"` in src/index.ts
 * died with ERR_MODULE_NOT_FOUND (reproduced on Node 22.13.1, 24.23.0 and
 * 26.15.0). The fix (TK-33) switches the dev script to `tsx src/index.ts`,
 * so the test now spawns whatever command package.json declares as `dev`.
 * Assertions are unchanged: the GraphQL endpoint must answer an
 * introspection query.
 */

const REPO_ROOT = path.join(import.meta.dirname, "..", "..");

type DevCommand = { bin: string; args: string[]; label: string };

/** Resolve the package.json `dev` script into a directly spawnable command. */
function devCommand(): DevCommand {
	const raw: unknown = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
	if (typeof raw !== "object" || raw === null || !("scripts" in raw)) {
		throw new Error("package.json has no scripts section");
	}
	const scripts: unknown = raw.scripts;
	if (typeof scripts !== "object" || scripts === null || !("dev" in scripts)) {
		throw new Error("package.json has no dev script");
	}
	const devScript: unknown = scripts.dev;
	if (typeof devScript !== "string" || devScript.trim() === "") {
		throw new Error("package.json dev script is not a non-empty string");
	}
	const [command, ...args] = devScript.trim().split(/\s+/);
	const bin = path.join(REPO_ROOT, "node_modules", ".bin", command);
	if (!fs.existsSync(bin)) {
		throw new Error(`dev script references a missing binary: ${command}`);
	}
	return { bin, args, label: devScript.trim() };
}
const GRAPHQL_ENDPOINT = "http://127.0.0.1:4000/";
const READY_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 250;

type ExitInfo = { code: number | null; signal: NodeJS.Signals | null; error?: Error };

type StartOutcome =
	| { kind: "exited"; exit: ExitInfo; stdout: string; stderr: string }
	| { kind: "timeout"; stdout: string; stderr: string }
	| { kind: "ready"; stdout: string; stderr: string };

const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

/** POST a trivial introspection query; true only when the Apollo endpoint answers. */
async function endpointAnswers(): Promise<boolean> {
	try {
		const response = await fetch(GRAPHQL_ENDPOINT, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ query: "{ __typename }" }),
		});
		return response.ok;
	} catch {
		return false; // ECONNREFUSED while the server is not listening yet
	}
}

/** Extract `data.__typename` from an unknown JSON body without unsafe access. */
function typenameOf(body: unknown): string | undefined {
	if (typeof body !== "object" || body === null || !("data" in body)) {
		return undefined;
	}
	const data: unknown = body.data;
	if (typeof data !== "object" || data === null || !("__typename" in data)) {
		return undefined;
	}
	const typename: unknown = data.__typename;
	return typeof typename === "string" ? typename : undefined;
}

/** Run the dev entrypoint until the endpoint answers, the process exits, or we time out. */
async function waitForStart(
	child: ChildProcessByStdio<null, Readable, Readable>,
): Promise<StartOutcome> {
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk: string | Buffer) => {
		stdout += chunk.toString();
	});
	child.stderr.on("data", (chunk: string | Buffer) => {
		stderr += chunk.toString();
	});

	const exitInfo = new Promise<ExitInfo>((resolve) => {
		child.once("exit", (code, signal) => {
			resolve({ code, signal });
		});
		child.once("error", (error) => {
			resolve({ code: null, signal: null, error });
		});
	});

	const deadline = Date.now() + READY_TIMEOUT_MS;
	for (;;) {
		const exit = await Promise.race([exitInfo, sleep(POLL_INTERVAL_MS).then(() => null)]);
		if (exit) {
			return { kind: "exited", exit, stdout, stderr };
		}
		if (await endpointAnswers()) {
			return { kind: "ready", stdout, stderr };
		}
		if (Date.now() >= deadline) {
			return { kind: "timeout", stdout, stderr };
		}
	}
}

describe("dev entrypoint (package.json `dev` script)", () => {
	it(
		"starts the GraphQL server so the dev endpoint becomes reachable",
		async () => {
			const cmd = devCommand();
			const child = spawn(cmd.bin, cmd.args, {
				cwd: REPO_ROOT,
				stdio: ["ignore", "pipe", "pipe"],
			});

			try {
				const outcome = await waitForStart(child);

				if (outcome.kind === "exited") {
					expect.fail(
						`dev script \`${cmd.label}\` exited (code: ${outcome.exit.code}, signal: ${outcome.exit.signal}) before the GraphQL endpoint on port 4000 was reachable.\n` +
							`error: ${outcome.exit.error?.message ?? "none"}\n` +
							`--- stdout ---\n${outcome.stdout}\n--- stderr ---\n${outcome.stderr}`,
					);
				}
				if (outcome.kind === "timeout") {
					expect.fail(
						`The GraphQL endpoint on port 4000 never answered within ${READY_TIMEOUT_MS} ms.\n` +
							`--- stdout ---\n${outcome.stdout}\n--- stderr ---\n${outcome.stderr}`,
					);
				}

				const response = await fetch(GRAPHQL_ENDPOINT, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ query: "{ __typename }" }),
				});
				expect(response.ok).toBe(true);

				const body: unknown = await response.json();
				// A root-level `{ __typename }` resolves against the root type,
				// so the server's answer is "Query" (spec: GraphQL 6.1 introspection).
				expect(typenameOf(body)).toBe("Query");
			} finally {
				if (child.exitCode === null) {
					child.kill("SIGKILL");
				}
			}
		},
		READY_TIMEOUT_MS + 10_000,
	);
});

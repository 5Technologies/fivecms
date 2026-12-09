import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

/**
 * Integration test for the `npm run dev` entrypoint (TK-32/TK-33/TK-34).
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
 *
 * TK-34 hardening: `tsx` is a wrapper that exec-spawns the real Node
 * server as a grandchild, so killing only the spawned pid leaks a server
 * holding port 4000 across runs, and that stale server can turn this test
 * green even when the dev command itself crashes (EADDRINUSE). The test now
 * (1) fails fast if port 4000 is already occupied before spawning, (2) runs
 * the child as its own process group and SIGKILLs the whole group, and
 * (3) asserts the child is still alive when the endpoint answers, so the
 * responder is provably our server.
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
const DEV_PORT = 4000;
const GRAPHQL_ENDPOINT = `http://127.0.0.1:${DEV_PORT}/`;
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

/** True when something already accepts TCP connections on the dev port. */
function portInUse(): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = net.connect({ host: "127.0.0.1", port: DEV_PORT });
		const settle = (result: boolean): void => {
			socket.destroy();
			resolve(result);
		};
		socket.once("connect", () => {
			settle(true);
		});
		socket.once("timeout", () => {
			settle(false);
		});
		socket.once("error", () => {
			settle(false);
		});
		socket.setTimeout(500);
	});
}

/**
 * SIGKILL the child's whole process group: tsx is a wrapper whose exec'd
 * Node grandchild owns the HTTP listener, and killing only the wrapper
 * leaks that server across test runs.
 */
function killProcessTree(child: ChildProcessByStdio<null, Readable, Readable>): void {
	if (child.pid === undefined || child.exitCode !== null) {
		return;
	}
	try {
		process.kill(-child.pid, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}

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
			if (await portInUse()) {
				expect.fail(
					`Port ${DEV_PORT} is already in use before spawning \`${cmd.label}\`. ` +
						"A stale server (e.g. leaked by an earlier run) would answer the query and turn this " +
						"test green without the dev command ever working. Kill it before rerunning.",
				);
			}
			const child = spawn(cmd.bin, cmd.args, {
				cwd: REPO_ROOT,
				stdio: ["ignore", "pipe", "pipe"],
				detached: true,
			});

			try {
				const outcome = await waitForStart(child);

				if (outcome.kind === "exited") {
					expect.fail(
						`dev script \`${cmd.label}\` exited (code: ${outcome.exit.code}, signal: ${outcome.exit.signal}) before the GraphQL endpoint on port ${DEV_PORT} was reachable.\n` +
							`error: ${outcome.exit.error?.message ?? "none"}\n` +
							`--- stdout ---\n${outcome.stdout}\n--- stderr ---\n${outcome.stderr}`,
					);
				}
				if (outcome.kind === "timeout") {
					expect.fail(
						`The GraphQL endpoint on port ${DEV_PORT} never answered within ${READY_TIMEOUT_MS} ms.\n` +
							`--- stdout ---\n${outcome.stdout}\n--- stderr ---\n${outcome.stderr}`,
					);
				}

				// The port was free before spawn, so whoever answered must be our
				// child: it must still be alive at this point.
				expect(child.exitCode).toBeNull();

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
				killProcessTree(child);
			}
		},
		READY_TIMEOUT_MS + 10_000,
	);
});

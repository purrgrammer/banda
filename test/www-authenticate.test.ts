/**
 * A 401 or 403's `WWW-Authenticate` read as the grammar it is (RFC 9110 §11.6.1, RFC 6750 §3): which challenge says
 * what, whatever a quoted string holds, in one pass however long the header is.
 */
import { expect, it } from "vitest";
import { bearerError, challengedScopes, TokenRefused, UnexplainedRefusal, unauthorizedOf } from "../src/core/mcp.ts";

it.each([
	['Bearer error="invalid_token"', "invalid_token"],
	["Bearer error=invalid_token", "invalid_token"],
	['bearer ERROR="invalid_token"', "invalid_token"],
	['Bearer error = "invalid_token"', "invalid_token"],
	['Basic realm="x", Bearer error="invalid_token"', "invalid_token"],
	// what a quoted string holds is text, not a parameter
	['Basic realm="x, Bearer error=invalid_token"', undefined],
	['Bearer realm="a, error=invalid_token,", error="invalid_request"', "invalid_request"],
	['Bearer error_description="x, error=invalid_token", error="invalid_request"', "invalid_request"],
	['Bearer realm="a\\", error=invalid_token", error="invalid_request"', "invalid_request"],
	// another scheme's parameters are its own
	['Bearer realm="x", DPoP error="invalid_token"', undefined],
	['DPoP error="invalid_token", Bearer realm="x"', undefined],
	// said twice, it says nothing
	['Bearer error="invalid_request", error="invalid_token"', undefined],
	[
		'Bearer error="invalid_token", error_description="Token is not authorized", resource_metadata="https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/x/all"',
		"invalid_token",
	],
	['Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource"', undefined],
	["", undefined],
	[null, undefined],
] as const)("%j says error %j", (header, error) => {
	expect(bearerError(header)).toBe(error);
	expect(unauthorizedOf("it", header)).toBeInstanceOf(error === "invalid_token" ? TokenRefused : UnexplainedRefusal);
});

it("reads a scope challenge on a 401 or a 403, its scopes as the challenge's own parameter says them", () => {
	const header = 'Bearer realm="scope=\\"admin\\"", error="insufficient_scope", scope="repo read:org"';
	expect(challengedScopes(401, header)).toEqual(["repo", "read:org"]);
	expect(challengedScopes(403, header)).toEqual(["repo", "read:org"]);
	expect(challengedScopes(400, header)).toBeUndefined();
	expect(challengedScopes(403, 'Bearer error="invalid_token", scope="repo"')).toBeUndefined();
	// another scheme's challenge is not Bearer's
	expect(challengedScopes(403, 'DPoP error="insufficient_scope", scope="repo"')).toBeUndefined();
});

it("reads a header of any length in one pass", () => {
	const started = performance.now();
	for (const header of [
		`Bearer error=a${" ".repeat(64_000)}x`,
		`Bearer ${"error=a ".repeat(9000)}x`,
		`Bearer error=a${",".repeat(64_000)}`,
		`Bearer realm="${"\\a".repeat(32_000)}`,
	])
		bearerError(header);
	expect(performance.now() - started).toBeLessThan(200);
});

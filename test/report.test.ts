/*
 * Copyright (c) 2026 Joe Abley
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * Where any part of this software is not protected by copyright, the
 * author claims no rights in it, and anyone may use, copy, modify and
 * distribute it for any purpose without restriction. The disclaimer
 * above applies to it too.
 */


import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_NAMES, parseReport, ReportError, unread } from
    "../src/report.ts";
import { failed, posted, report, unreadReport } from "./helpers.ts";

test("a report is read, pairs in order", () => {
	const r = parseReport(posted("com", { pairs: "13/2=2 8/2=1" }), "czds");
	assert.deepEqual(r, { zone: "com", source: "czds",
	    started: Date.parse("2026-12-26T07:17:00Z"),
	    finished: Date.parse("2026-12-26T07:17:02Z"), error: null,
	    counts: { serial: 2026122500, records: 17, unreadable: 0, soas: 2,
		lastType: "SOA", delegations: 4, signed: 3, pairs: [
		{ algorithm: 8, digestType: 2, delegations: 1 },
		{ algorithm: 13, digestType: 2, delegations: 2 }],
		candidates: [] } });
	assert.equal(parseReport(posted("."), "axfr").zone, ".");
	assert.equal(parseReport(posted("com.example"), "registry").zone,
	    "com.example");
});

test("names to look up are kept apart", () => {
	const ds = [{ algorithm: 13, digest_type: 2, delegations: 2,
	    examples: ["a.com.", "B.COM."] },
	    { algorithm: 8, digest_type: 2, delegations: 1 }];
	assert.deepEqual(parseReport(posted("com", { ds }), "czds").counts!
	    .candidates, [{ algorithm: 13, digestType: 2,
		names: ["a.com.", "B.COM."] }]);
});

test("a report may have more in it than we know of", () => {
	assert.equal(unread(report("com", { cds: { any: ["thing"] } })), null);
});

test("a report that makes no sense is refused, with nothing of it repeated",
    () => {
	const pair = { algorithm: 13, digest_type: 2, delegations: 1 };
	const secret = "secret.example.";
	for (const [what, body] of [
	    ["not JSON", secret],
	    ["null", "null"],
	    ["a list", "[]"],
	    ...Object.entries({ version: 2, ok: "true", zone: "secret example.",
		started: secret, finished: "2026-13-45T00:00:00Z", serial: -1,
		records: 1.5, unreadable: "0", soas: null, last_type: secret,
		delegations: 2 ** 60, signed: undefined, ds: {} })
		.map(([k, v]) => [k, posted("com", { [k]: v })]),
	    ["no final dot", posted("com", { zone: "com" })],
	    ["an algorithm", posted("com", { ds: [{ ...pair, algorithm: 256 }] })],
	    ["a digest type", posted("com",
		{ ds: [{ ...pair, digest_type: "2" }] })],
	    ["none", posted("com", { ds: [{ ...pair, delegations: 0 }] })],
	    ["twice", posted("com", { ds: [pair, pair] })],
	    ["another zone's name", posted("com",
		{ ds: [{ ...pair, examples: [secret] }] })],
	    ["a name with a blank", posted("com",
		{ ds: [{ ...pair, examples: ["a b.com."] }] })],
	    ["too many names", posted("com", { ds: [{ ...pair,
		examples: Array(MAX_NAMES + 1).fill("a.com.") }] })],
	    ["no reason", failed("com", "")],
	    ["a reason of two lines", failed("com", "a\nb")],
	] as [string, string][])
		assert.throws(() => parseReport(body, "registry"), (e) =>
		    e instanceof ReportError && !e.message.includes("secret"),
		    what);
});

test("a zone counts as read only if all of it was", () => {
	const cut = { soas: 1, last_type: "RRSIG", records: 49793 };
	assert.equal(unread(report("com")), null);
	assert.equal(unread(report("com", cut)), "the zone does not end with " +
	    "its SOA, but with a record of type RRSIG: it has 1 SOA in 49793 " +
	    "records");
	// Its only record.
	assert.match(unread(report("com", { soas: 1, records: 1 }))!, /1 record$/);
	assert.match(unread(report("com", { soas: 2, last_type: "NS" }))!,
	    /type NS: it has 2 SOAs/);
	assert.equal(unread(unreadReport("com")), "the zone transfer failed");
	// Odd lines have never stopped us from reading a file from CZDS.
	assert.equal(unread(report("com", { unreadable: 1 })), null);
});

test("a registry may count a zone file, which has one SOA", () => {
	assert.equal(unread(report("com", { soas: 1, last_type: "NS" },
	    "registry")), null);
	assert.equal(unread(report("com", { unreadable: 1 }, "registry")),
	    "it has 1 line that could not be read");
	assert.equal(unread(unreadReport("com", "it took too long",
	    "registry")), "it took too long");
});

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
import { MAX_BODY, post, type Receiver } from "../src/receive.ts";
import { bearer, hashOf, newToken, REPORTERS, wrong } from
    "../src/reporters.ts";
import { TRANSFERS } from "../src/transfers.ts";

const TOKEN = "abc-DEF_".repeat(6).slice(0, 43);

async function send(init: RequestInit, more: Partial<Receiver> = {}) {
	const got: string[][] = [];
	const response = await post(new Request("https://tldparams.org/report",
	    { method: "POST", headers: { "Authorization": `Bearer ${TOKEN}` },
	    ...init }), { allowed: async () => true,
	    report: async (...args) => {
		got.push(args);
		return { status: 200, words: "Thank you." };
	    }, ...more });
	return { got, status: response.status, text: await response.text(),
	    headers: response.headers };
}

test("a report is passed on, with the hash of its token", async () => {
	const { got, status, text, headers } = await send({ body: "{é}" });
	assert.deepEqual([status, text], [200, "Thank you.\n"]);
	assert.deepEqual(got, [[await hashOf(TOKEN), "{é}"]]);
	assert.equal(headers.get("Cache-Control"), "no-store");
});

test("what is not a report is refused before anything is done with it",
    async () => {
	const long = "x".repeat(MAX_BODY + 1);
	for (const [status, init, more] of [
	    [405, { method: "GET" }], [405, { method: "PUT", body: "{}" }],
	    [401, { headers: {}, body: "{}" }],
	    [401, { headers: { "Authorization": "Bearer short" }, body: "{}" }],
	    [401, { headers: { "Authorization": `Basic ${TOKEN}` }, body: "{}" }],
	    [413, { body: long }],
	    [429, { body: "{}" }, { allowed: async () => false }],
	] as [number, RequestInit, Partial<Receiver>?][]) {
		const answer = await send(init, more);
		assert.equal(answer.status, status);
		assert.deepEqual(answer.got, []);
	}
	assert.equal((await send({ body: long.slice(1) })).status, 200);
	assert.equal((await send({})).got[0]![1], "");
});

test("a token is as ds-report.py makes them", async () => {
	const tokens = Array.from({ length: 50 }, newToken);
	assert.equal(new Set(tokens).size, 50);
	for (const t of tokens)
		assert.equal(bearer(`Bearer ${t}`), t);
	// As sha256(1) has it.
	assert.equal(await hashOf("abc"), "ba7816bf8f01cfea414140de5dae2223" +
	    "b00361a396177a9cb410ff61f20015ad");
});

test("the registries that may report are listed as they should be", () => {
	assert.deepEqual(REPORTERS.map(wrong).filter((w) => w !== null), []);
	const zones = REPORTERS.flatMap((r) => r.zones);
	assert.equal(new Set(zones).size, zones.length);
	assert.equal(new Set(REPORTERS.map((r) => r.sha256)).size,
	    REPORTERS.length);
	// Those we transfer have a reading each day already.
	assert.deepEqual(TRANSFERS.filter((t) => zones.includes(t.zone)), []);

	const good = { by: "Someone", zones: ["example", "com.example"],
	    sha256: "0a".repeat(32) };
	assert.equal(wrong(good), null);
	assert.match(wrong({ ...good, by: "" })!, /whose/);
	for (const zones of [[], ["example."], ["Example"], ["."], ["a..b"]])
		assert.match(wrong({ ...good, zones })!, /zones/);
	assert.match(wrong({ ...good, sha256: TOKEN })!, /SHA-256/);
});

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
import type { Example } from "../src/examples.ts";
import { NO_OFFERS, update } from "../src/offers.ts";
import type { Report } from "../src/report.ts";
import { answer } from "../src/site.ts";
import { status, type Status } from "../src/status.ts";
import { CloudStore } from "../src/store.ts";
import type { Transfer } from "../src/transfers.ts";
import { database, manyTlds, MemoryBucket, report, unreadReport } from
    "./helpers.ts";

const at = (day: number, hour = 13) => Date.UTC(2026, 11, day, hour);

const reporters = [{ by: "R", zones: ["nl", "com.nl", "uk"],
    sha256: "0".repeat(64) }];
const transfers: Transfer[] = [".", "se", "li"].map((zone) => ({ zone,
    servers: ["192.0.2.1"], offered: "https://registry.example/", by: "R" }));

async function make() {
	const { d1 } = await database();
	const bucket = new MemoryBucket() as unknown as R2Bucket;
	const store = new CloudStore(d1, bucket);
	let offers = NO_OFFERS;
	return { store,
	    get: async (path: string, now: number) => (await answer(new Request(
		`https://tldparams.org${path}`), { DB: d1, BUCKET: bucket,
		statements: [] }, now)).text(),
	    look: (now: number, r = reporters, t = transfers, e: Example[] = []) =>
		status(d1, now, r, t, e),
	    day: async (n: number, zones: string[], reports: Report[]) => {
		const day = `2026-12-${n}`;
		offers = update(offers, day, zones).offers;
		await store.offered(day, at(n, 7), offers);
		await store.readings(day, reports);
	    } };
}

const parts = (s: Status) => s.parts.map((p) =>
    `${p.source} ${p.collected}/${p.expected}`).join(", ");
const problems = (s: Status) => s.problems.map((p) =>
    `${p.zone ?? "CZDS"} ${p.worked}: ${p.detail}`);
const all = [report("com"), report("org"), report(".", {}, "axfr"),
    report("se", {}, "axfr"), report("li", {}, "axfr"),
    report("nl", {}, "registry"), report("com.nl", {}, "registry"),
    report("uk", {}, "registry")];

test("when everything works, there are only numbers", async () => {
	const { day, look, get } = await make();
	await day(20, ["com", "org"], all);
	assert.equal(parts(await look(at(20))), "czds 2/2, axfr 3/3, registry 3/3");
	assert.deepEqual((await look(at(20))).problems, []);
	// The next day's run is not late until noon.
	assert.deepEqual((await look(at(21, 11))).problems, []);
	assert.notDeepEqual((await look(at(21, 12))).problems, []);
	const page = await get("/status", at(20));
	assert.match(page, /<h1 class="small">Status/);
	assert.match(page, /href="\/status.json"/);
});

test("what does not work is listed, the oldest last, and why", async () => {
	const { day, look } = await make();
	await day(20, ["com", "org", "gov", "app", "gone"], [...all,
	    unreadReport("gov", "it was cut short"), report("app"),
	    unreadReport("gone")]);
	await day(21, ["com", "org", "gov"], [report("com"), report("org"),
	    unreadReport("gov", "it was cut short"), report(".", {}, "axfr"),
	    report("li", {}, "axfr"), report("nl", {}, "registry"),
	    unreadReport("uk", "its own business", "registry")]);
	await day(22, ["com", "org", "gov", "new"], [report("com"),
	    unreadReport("org", "the download failed"),
	    unreadReport("gov", "it was cut short"), report(".", {}, "axfr"),
	    unreadReport("li", "kdig 1", "axfr")]);
	const s = await look(at(22));
	assert.equal(parts(s), "czds 1/5, axfr 1/3, registry 1/3");
	assert.deepEqual(problems(s), [
	    "new null: We have not tried it yet.",
	    "li 2026-12-21: On 22 December 2026: kdig 1.",
	    "org 2026-12-21: On 22 December 2026: the download failed.",
	    "app 2026-12-20: CZDS last offered it to us on 20 December 2026.",
	    "com.nl 2026-12-20: Its registry has sent no report since.",
	    "gov null: On 22 December 2026: it was cut short.",
	    "se 2026-12-20: We have not tried it since.",
	    "uk 2026-12-20: Its registry could not count it on 21 December 2026.",
	]);
});

test("a problem that is known is shown before noon", async () => {
	const { day, look } = await make();
	await day(20, ["com", "org"], all);
	await day(21, ["com"], [unreadReport("com", "cut short")]);
	assert.deepEqual(problems(await look(at(21, 8))), [
	    "com 2026-12-20: On 21 December 2026: cut short.",
	    "org 2026-12-20: CZDS last offered it to us on 20 December 2026."]);
	assert.equal(parts(await look(at(21, 8))),
	    "czds 0/2, axfr 3/3, registry 3/3");
});

test("if CZDS gives us no list, that is one problem and not a thousand",
    async () => {
	const { day, look } = await make();
	await day(20, ["com", "org", "gov"], [...all, unreadReport("gov")]);
	await day(20, ["com", "org", "gov"], []);
	const s = await look(at(21), []);
	assert.equal(parts(s), "czds 0/3, axfr 0/3");
	assert.deepEqual(problems(s).filter((p) => !p.includes("tried it")), [
	    "CZDS 2026-12-20: It has not given us its list of zones since, so " +
	    "none of them can be read."]);
});

test("if CZDS has never given us a list, that is a problem too", async () => {
	const { look } = await make();
	assert.deepEqual(problems(await look(at(20), [], [])),
	    ["CZDS null: It has never given us its list of zones."]);
});

test("a TLD that has left the root zone is not a problem", async () => {
	const { day, look, store } = await make();
	await store.everyTld("2026-12-20", manyTlds("com", "org", "app"));
	await day(20, ["com", "org", "app"], [...all, report("app")]);
	await store.everyTld("2026-12-21", manyTlds("com", "org"));
	await day(21, ["com", "org"], all);
	assert.deepEqual((await look(at(21))).problems, []);
});

test("one that we never heard from is there, and one taken off a list is not",
    async () => {
	const { day, look } = await make();
	await day(20, ["com", "org"], all.slice(0, 2));
	const s = await look(at(20), reporters.map((r) => ({ ...r,
	    zones: ["nl"] })), transfers.slice(1, 2));
	assert.deepEqual(problems(s), [
	    "nl null: Its registry has not sent a report yet.",
	    "se null: We have not tried it yet."]);
	await day(20, ["com", "org"], all);
	assert.deepEqual((await look(at(20), [], [])).problems, []);
});

test("the page, its text and its JSON say the same", async () => {
	const { day, get } = await make();
	await day(20, ["com", "one"], [report("com"), unreadReport("one",
	    "a <b> & c"), report(".", {}, "axfr")]);
	const page = await get("/status", at(20));
	assert.match(page, /2 of \d+ zones were collected as expected/);
	assert.match(page, /<a href="\/ds\/tld\/one">\.one<\/a><\/th><td>Never<\/td>/);
	assert.match(page, /a &#60;b&#62; &#38; c/);
	assert.match(page, /list of zones on 20 December 2026, 07:00 UTC/);
	assert.match(await get("/status.txt", at(20)), /^one +never +On 20/m);
	const json = JSON.parse(await get("/status.json", at(20)));
	assert.equal(json.askedAt, at(20, 7));
	assert.ok(json.problems.some((p: any) => p.zone === "one" &&
	    p.worked === null));
});

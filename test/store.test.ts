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
import { parseRegistry } from "../src/iana.ts";
import { NO_OFFERS, update } from "../src/offers.ts";
import type { Proof } from "../src/proof.ts";
import { CloudStore } from "../src/store.ts";
import { database, iana, MemoryBucket, report, unreadReport } from "./helpers.ts";

const [ONE, TWO, THREE] = ["2026-12-26", "2026-12-27", "2026-12-28"];

async function open() {
	const { db, d1 } = await database();
	const bucket = new MemoryBucket();
	const store = new CloudStore(d1, bucket as unknown as R2Bucket);
	const rows = (sql: string) => db.prepare(sql).all().map(
	    (r: object) => Object.values(r));
	return { store, bucket, rows };
}

test("a day's totals are kept, and a zone not read has none", async () => {
	const { store, rows } = await open();
	const day = [report("com"), unreadReport("org")];
	await store.readings(ONE, day);
	// Again, as after an answer that was lost.
	await store.readings(ONE, day);
	await store.readings(ONE, []);
	assert.deepEqual(rows(`SELECT tld, day, started, why, serial,
	    delegations, signed FROM readings`), [
	    ["com", ONE, 1798269420000, null, 2026122500, 4, 3],
	    ["org", ONE, 1798269420000, "the zone transfer failed", null, null,
		null]]);
	assert.deepEqual(rows(`SELECT lines, odd_lines, seconds FROM readings
	    WHERE tld = 'com'`), [[17, 0, 2]]);
	assert.deepEqual(rows("SELECT * FROM totals"),
	    [["com", ONE, 8, 2, 1], ["com", ONE, 13, 2, 2]]);
});

test("a transfer that failed, or was cut short, has no totals", async () => {
	const { store, rows } = await open();
	await store.readings(ONE, [report("se", {}, "axfr"),
	    unreadReport("nu", "the transfer failed: kdig 1", "axfr"),
	    report("ee", { soas: 1, last_type: "NS" }, "axfr"),
	    report("com")]);
	assert.deepEqual(rows("SELECT tld, why, source FROM readings"), [
	    ["com", null, "czds"],
	    ["ee", "the zone does not end with its SOA, but with a record of " +
		"type NS: it has 1 SOA in 17 records", "axfr"],
	    ["nu", "the transfer failed: kdig 1", "axfr"],
	    ["se", null, "axfr"]]);
	assert.deepEqual(rows("SELECT DISTINCT tld FROM totals"),
	    [["com"], ["se"]]);
	assert.deepEqual(rows("SELECT tld, source FROM tlds WHERE tld < 'f'"),
	    [["com", "czds"], ["ee", "axfr"]]);
});

test("a zone's report replaces an earlier one for the day", async () => {
	const { store, rows } = await open();
	await store.readings(ONE, [report("com"), report("org")]);
	await store.readings(TWO, [report("com")]);
	await store.readings(ONE, [
	    report("com", { pairs: "13/2=2" })]);
	assert.deepEqual(rows("SELECT * FROM totals"),
	    [["com", ONE, 13, 2, 2], ["com", TWO, 8, 2, 1],
	    ["com", TWO, 13, 2, 2], ["org", ONE, 8, 2, 1],
	    ["org", ONE, 13, 2, 2]]);
	await store.readings(ONE, [unreadReport("org")]);
	assert.deepEqual(rows(`SELECT * FROM totals WHERE tld = 'org'`), []);
});

test("a pair keeps its first day, and its last", async () => {
	const { store, rows } = await open();
	await store.readings(ONE, [report("com")]);
	await store.readings(TWO, [report("com", { pairs: "13/2=9" })]);
	await store.readings(THREE, [unreadReport("com")]);
	assert.deepEqual(rows("SELECT * FROM sightings"),
	    [["com", 8, 2, ONE, ONE, 1], ["com", 13, 2, ONE, TWO, 9]]);
});

test("spans of days on which zones were offered", async () => {
	const { store, rows } = await open();
	let offers = NO_OFFERS;
	for (const [day, zones] of [[ONE, ["com", "org"]], [TWO, ["com"]],
	    [THREE, ["com", "org"]]] as [string, string[]][]) {
		offers = update(offers, day, zones).offers;
		await store.offered(day, 1, offers);
	}
	assert.deepEqual(rows("SELECT * FROM offers"),
	    [["com", ONE, THREE], ["org", ONE, ONE], ["org", THREE, THREE]]);
	assert.deepEqual(rows("SELECT * FROM days"),
	    [[ONE, 1, 2], [TWO, 1, 1], [THREE, 1, 2]]);
});

test("the day's file holds all of the day and nothing else", async () => {
	const { store, bucket } = await open();
	await store.offered(ONE, 1, update(NO_OFFERS, ONE,
	    ["com", "org", "nl"]).offers);
	await store.readings(ONE, [report("com"),
	    unreadReport("org")]);
	await store.readings(TWO, [report("nl")]);
	await store.finish(ONE);
	assert.deepEqual([...bucket.objects.keys()],
	    [`totals/2026/${ONE}.json`]);
	const file = JSON.parse([...bucket.objects.values()][0]!);
	assert.equal(file.day, ONE);
	assert.deepEqual(file.offered, ["com", "nl", "org"]);
	assert.deepEqual(file.readings.map((r: any) => [r.tld, r.why]),
	    [["com", null], ["org", "the zone transfer failed"]]);
	assert.deepEqual(file.totals, [
	    { tld: "com", algorithm: 8, digest_type: 2, delegations: 1 },
	    { tld: "com", algorithm: 13, digest_type: 2, delegations: 2 }]);
});

test("each version of a registry is kept once", async () => {
	const { store, bucket, rows } = await open();
	const xml = iana("digests");
	const later = xml.replace("2026-12-03", "2027-01-04");
	for (const [x, at] of [[xml, 1], [xml, 2], [later, 3]] as const)
		await store.registry("digests", x, parseRegistry("digests", x),
		    at);
	assert.deepEqual(rows(`SELECT name, updated, first_seen, last_seen
	    FROM registries ORDER BY updated`),
	    [["digests", "2026-12-03", 1, 2], ["digests", "2027-01-04", 3, 3]]);
	assert.deepEqual([...bucket.objects.values()], [xml, later]);
	assert.deepEqual(rows("SELECT object FROM registries").flat().sort(),
	    [...bucket.objects.keys()].sort());
});

test("pairs seen today whose proof is from before are overdue", async () => {
	const { store } = await open();
	const TODAY = Date.parse(`${TWO}T00:00:00Z`);
	const proof = (tld: string, algorithm: number, at: number): Proof => ({
	    tld, algorithm, digestType: 2, name: `${algorithm}.${tld}`,
	    verdict: "valid", answers: [{ question: "", server: "192.0.2.1",
		at, response: new Uint8Array() }] });
	await store.readings(ONE, [report("com"), report("org"),
	    report("net")]);
	// .net is not read on the second day.
	await store.readings(TWO, [report("com"), report("org")]);
	await store.proofs([proof("com", 8, TODAY),
	    proof("com", 13, TODAY - 1)]);
	await store.proofs([proof("net", 8, TODAY - 1)]);
	// .org has never been proved, and there is no name to ask for.
	assert.deepEqual(await store.overdue(TWO), [
	    { zone: "com", candidates: [
		{ algorithm: 13, digestType: 2, names: ["13.com"] }] },
	    { zone: "org", candidates: [
		{ algorithm: 8, digestType: 2, names: [] },
		{ algorithm: 13, digestType: 2, names: [] }] }]);
});

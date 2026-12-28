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


/*
 * POST /report: a report on a zone (src/report.ts), from our Container or
 * from a registry. This checks the request, and the Durable Object, which
 * knows the Container's token, does the rest: receive() in src/run.ts.
 * Every answer is a line of text, which ds-report.py shows.
 */

import { bearer, hashOf } from "./reporters.ts";

export interface Answer {
	status: number;
	words: string;
}

export interface Receiver {
	// Whether this address may post now.
	allowed(address: string): Promise<boolean>;
	report(hash: string, body: string): Promise<Answer>;
}

// Eight names for each of a few hundred pairs would fit.
export const MAX_BODY = 1024 * 1024;

export async function post(request: Request, to: Receiver): Promise<Response> {
	const { status, words } = await answer(request, to);
	return new Response(`${words}\n`, { status, headers: {
		"Content-Type": "text/plain; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Content-Type-Options": "nosniff",
		...(status === 405 ? { "Allow": "POST" } : {}),
		...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
	} });
}

async function answer(request: Request, to: Receiver): Promise<Answer> {
	if (request.method !== "POST")
		return { status: 405, words: "This is where registries post reports " +
		    "on their zones: see https://github.com/strandkip/matuku" };
	if (!await to.allowed(request.headers.get("CF-Connecting-IP") ?? ""))
		return { status: 429, words: "Too many reports. Try again later." };
	const token = bearer(request.headers.get("Authorization"));
	if (token === null)
		return { status: 401, words: "There is no token, or it is not one " +
		    "that ds-report.py made." };
	const body = await read(request);
	if (body === null)
		return { status: 413, words: "The report is too long." };
	return await to.report(await hashOf(token), body);
}

// The body, or null if it is too long.
async function read(request: Request): Promise<string | null> {
	const decoder = new TextDecoder();
	let text = "";
	let length = 0;
	const reader = request.body?.getReader();
	while (reader !== undefined) {
		const { done, value } = await reader.read();
		if (done)
			break;
		length += value.byteLength;
		if (length > MAX_BODY) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}

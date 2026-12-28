#!/usr/bin/env python3
#
# Copyright (c) 2026 Joe Abley
#
# Permission to use, copy, modify, and distribute this software for any
# purpose with or without fee is hereby granted, provided that the above
# copyright notice and this permission notice appear in all copies.
#
# THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
# WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
# MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
# ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
# WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
# ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
# OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
#
# Where any part of this software is not protected by copyright, the
# author claims no rights in it, and anyone may use, copy, modify and
# distribute it for any purpose without restriction. The disclaimer
# above applies to it too.
#
# A stand-in for the site, for tests/run-tests.sh. usage: site.py DIRECTORY
#
# It listens on a port of its own, which it writes to DIRECTORY/port, and
# keeps the Nth report posted as DIRECTORY/N, and its Authorization header as
# DIRECTORY/N.auth. It answers with the statuses in DIRECTORY/answers, if there
# is one, and after that with 200.

import http.server
import os
import sys

os.chdir(sys.argv[1])


class Site(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        n = 1
        while os.path.exists(str(n)):
            n += 1
        with open(str(n), "wb") as f:
            f.write(body)
        with open(f"{n}.auth", "w") as f:
            f.write(self.headers["Authorization"])
        statuses = []
        if os.path.exists("answers"):
            with open("answers") as f:
                statuses = f.read().split()
            with open("answers", "w") as f:
                f.write(" ".join(statuses[1:]))
        status = int(statuses[0]) if statuses else 200
        self.send_response(status)
        self.end_headers()
        # What it says when it refuses is long, and not all ASCII.
        self.wfile.write(b"Thank you.\n" if status == 200 else
                         b"No,\nthanks\xff " + 300 * b"x")

    def log_message(self, *args):
        pass


server = http.server.HTTPServer(("127.0.0.1", 0), Site)
with open("port.new", "w") as f:
    f.write(str(server.server_address[1]))
os.rename("port.new", "port")
server.serve_forever()

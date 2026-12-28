#!/bin/sh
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
# Tests for the collector, container/collect and ds-report.py, on made-up
# zones, with stand-ins for curl, kdig and the site. TAP output.
#
# usage: [SH=shell] [PYTHON=python3] sh tests/run-tests.sh

set -u
LC_ALL=C
export LC_ALL

cd "${0%/*}/.." || exit 2
top=$(pwd)
sh=${SH:-sh}
python=${PYTHON:-python3}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/matuku.XXXXXXXXXX") || exit 2
server=
trap '[ -z "$server" ] || kill "$server"; rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM

n=0
failed=0

# is GOT WANTED NAME
is()
{
  n=$((n + 1))
  if [ "$1" = "$2" ]
  then
    echo "ok $n - $3"
  else
    failed=$((failed + 1))
    echo "not ok $n - $3"
    printf '%s\n' "$1" | sed 's/^/# got:    /'
    printf '%s\n' "$2" | sed 's/^/# wanted: /'
  fi
}

# count [OPTION ...]: report on the zone on standard input.
count()
{
  $python container/ds-report.py "$@" >"$tmp/report" 2>"$tmp/said"
}

# value KEY ...: what the last report has for each.
value()
{
  for key
  do
    sed -n "s/^  \"$key\": \(.*[^,]\),*\$/\1/p" "$tmp/report"
  done | tr '\n' ' ' | sed 's/ $//'
}

# pairs: those of the last report, as "algorithm/digest type=delegations",
# each with its examples, if it has any.
pairs()
{
  sed -n -e 's/^    {"algorithm": \([0-9]*\), "digest_type": \([0-9]*\), "delegations": \([0-9]*\)/\1\/\2=\3/' \
      -e 's/, "examples": \[\(.*\)\]/ \1/' -e '/^[0-9]/s/},*$//p' "$tmp/report"
}

# record OWNER TYPE RDATA
record()
{
  printf '%s\t86400\tin\t%s\t%s\n' "$1" "$2" "$3"
}

soa()
{
  record "$1" soa "a.nic.$1 hostmaster.nic.$1 2026122500 1800 900 604800 86400"
}

digest=0123456789abcdef

# A signed TLD. dup has two DS records with one pair, and one with
# another.
zone()
{
  soa example.
  record example. dnskey '257 3 13 AAAA'
  record example. ns a.nic.example.
  record example. ns b.nic.example.
  record a.nic.example. a 192.0.2.1
  record bare.example. ns ns1.bare.example.
  record dup.example. ds "1 8 2 $digest"
  record dup.example. ds "2 8 2 $digest"
  record dup.example. ds "2 13 2 $digest"
  record dup.example. ns ns1.example.net.
  record dup.example. ns ns2.example.net.
  record dup.example. rrsig 'ds 13 2 86400 20270101000000 20261220000000 1 example. AAAA'
  record one.example. ds "3 13 4 $digest"
  record one.example. ns ns1.example.net.
  record two.example. ds "4 13 2 $digest"
  record two.example. ns ns1.example.net.
}

{ zone; soa example.; } >"$tmp/example"
count <"$tmp/example"
is "$? $(sed 's/T..:..:..Z/T/' "$tmp/report")" "0 {
  \"version\": 1,
  \"ok\": true,
  \"started\": \"$(date -u +%Y-%m-%d)T\",
  \"finished\": \"$(date -u +%Y-%m-%d)T\",
  \"zone\": \"example.\",
  \"serial\": 2026122500,
  \"records\": 17,
  \"unreadable\": 0,
  \"soas\": 2,
  \"last_type\": \"SOA\",
  \"delegations\": 4,
  \"signed\": 3,
  \"ds\": [
    {\"algorithm\": 8, \"digest_type\": 2, \"delegations\": 1},
    {\"algorithm\": 13, \"digest_type\": 2, \"delegations\": 2},
    {\"algorithm\": 13, \"digest_type\": 4, \"delegations\": 1}
  ]
}" 'a zone is counted, and no name in it is printed'

tr '[:lower:]' '[:upper:]' <"$tmp/example" | count --names 8
is "$(value zone delegations signed) $(pairs | tr '\n' ' ')" \
    '"example." 4 3 8/2=1 "dup.example." 13/2=2 "dup.example.", "two.example." 13/4=1 "one.example." ' \
    'a zone in capitals is counted the same, with examples if asked'

count --names <"$tmp/example"
is "$(pairs | sed -n 2p)" '13/2=2 "dup.example."' \
    'one example is given if no number is'

# As a zone file sorted by a name server may have it.
{
  record example. ns a.nic.example.
  soa example.
  record a.example. ns ns1.example.net.
} | count
is "$(value delegations soas last_type)" '1 1 "NS"' \
    "the zone's own NS records are not a delegation, wherever they are"

{
  record EXAMPLE. ns a.nic.example.
  record bare.example. ns ns1.bare.example.
  record com.example. ns a.nic.example.
  soa example.
} | count --skip com.example
is "$(value delegations)" 1 \
    'nor are they if others come between them and the SOA record'

{
  record com.example. ns a.nic.example.
  soa com.example.
  record a.com.example. ns ns1.example.net.
} | count --skip com.example edu.example
is "$(value delegations)" 1 \
    "nor are they in a zone that is itself among those to skip"

# dup.example has both of the pairs with algorithm 8.
for case in cat 'tr [:lower:] [:upper:]'
do
  $case <"$tmp/example" | count --names 8 --skip one.other Dup.Example one.exampl
  is "$(value delegations signed) $(pairs | tr '\n' ' ')" \
      '3 2 13/2=1 "two.example." 13/4=1 "one.example." ' \
      "a zone below that names are registered in is not counted ($case)"
done

# What cannot be counted has a reason, and no totals. "|" is a line break.
while IFS='~' read -r lines reason
do
  {
    zone
    printf '%s\n' "$lines" | tr '|' '\n'
  } | count --zone example
  is "$? $(value ok error zone serial ds)" "1 false \"$reason\" \"example.\"" \
      "it says that $reason"
done <<'EOF'
; Transfer failed.~the zone transfer failed
;; communications error to 192.0.2.1#53: timed out~the zone transfer failed
secret.exam|; failed: the download failed: curl 18, HTTP 200~the download failed: curl 18, HTTP 200
other. 1 IN SOA a. b. 1 1 1 1 1~there is more than one zone
example. 1 IN SOA a. b. 1 1 1 1 1~its SOA records have different serial numbers
EOF

: | count
is "$? $(value ok error zone)" '1 false "there was nothing to read" null' \
    'there was nothing to read'
record a.example. ns b. | count
is "$? $(value error)" '1 "there is no SOA record"' 'there is no SOA record'
count --zone example.net <"$tmp/example"
is "$? $(value error)" '1 "this is a different zone"' 'it is a different zone'
{ cat "$tmp/example"; sleep 3; } | count --zone example --hours 0.0002
is "$? $(value error)" '1 "it took too long"' 'a zone that stalls is given up'

{
  soa example.
  echo '; a comment about secret.example.'
  echo ''
  echo '$TTL 86400'
  printf 'secret.example.\tin\tns\tns1.example.net.\n'
  printf 'secret.example.\t60\tin\tns\n'
  soa example.
} | count
is "$(value records unreadable delegations) $(grep -c secret "$tmp/report")" \
    '2 3 0 0' 'lines that are not whole records are counted, and not printed'

{
  soa example.
  record a.example. ds "1 256 2 $digest"
  record b.example. ds "1 8 x $digest"
  record c.example. ds '1 8 2'
  record d.example. ds "1 008 02 $digest"
  record e.example. ds "1 8 2 $digest"
  record f.example. ds '1 8 2 0123 4567'
  record g.example. ds '1 8 2 nonsense'
} | count
is "$(value unreadable signed) $(pairs)" '4 3 8/2=3' \
    'DS records that make no sense are not counted as pairs'

{
  soa example.
  for i in 1 2 3 4 5 6 7 8 9
  do
    record "$i.example." ds "1 8 2 $digest"
  done
} | count --names 8
is "$(pairs | tr ' ' '\n' | grep -c example)" 8 \
    'there are no more examples than were asked for'

# Tokens.

count --new-token "$tmp/new"
is "$? $(cat "$tmp/report")" "0 sha256 $($python -c '
import hashlib, sys
print(hashlib.sha256(open(sys.argv[1]).read().strip().encode()).hexdigest())
' "$tmp/new")" 'a new token is made, and only its hash printed'
is "$(tr -d 'A-Za-z0-9_\n-' <"$tmp/new" | wc -c | tr -d ' ') $(
    wc -c <"$tmp/new" | tr -d ' ') $(ls -l "$tmp/new" | cut -c 1-10)" \
    '0 44 -rw-------' 'only its owner can read it'
cp "$tmp/new" "$tmp/kept"
count --new-token "$tmp/new"
is "$? $(cmp "$tmp/new" "$tmp/kept")" '1 ' 'a token is never written over'
count --send "$tmp/new" <"$tmp/example"
is "$?" 2 '--send needs --zone'

# The site, and a copy of the script that sends to it and does not wait long.

posted=$tmp/posted
mkdir "$posted"
$python tests/stubs/site.py "$posted" &
server=$!
i=0
until [ -s "$posted/port" ] || [ "$i" -eq 50 ]
do
  sleep 0.1
  i=$((i + 1))
done
sed -e "s,https://tldparams.org,http://127.0.0.1:$(cat "$posted/port")," \
    -e 's/^WAITS = [^#]*/WAITS = 0, 0, 0/' container/ds-report.py >"$tmp/ds-report.py"
no_proxy=127.0.0.1
export no_proxy

# posts: how many there have been, which are then forgotten.
posts()
{
  find "$posted" -name '*.auth' | wc -l | tr -d ' '
  rm -f "${posted:?}"/[0-9]*
}

# send: report on the example, and send it.
send()
{
  $python "$tmp/ds-report.py" --zone EXAMPLE --send "$tmp/new" \
      <"$tmp/example" >"$tmp/report" 2>"$tmp/said"
}

send
is "$? $(cat "$tmp/said")" '0 Thank you.' 'a report is sent'
is "$(cat "$posted/1.auth") $(cmp "$posted/1" "$tmp/report")" \
    "Bearer $(cat "$tmp/new") " 'and what is sent is what is printed'
posts >/dev/null
echo '503 503' >"$posted/answers"
send
is "$? $(posts)" '0 3' 'it is sent again if the site cannot take it'
echo '503 503 503 503' >"$posted/answers"
send
is "$? $(posts) $(grep -c 'was not sent' "$tmp/said")" '1 4 1' \
    'but not for ever'
echo 403 >"$posted/answers"
send
is "$? $(posts)" '1 1' 'it is not sent again if the site refuses it'
is "$(sed 's/thanks.*/thanks/' "$tmp/said") $(tr -cd x <"$tmp/said" | wc -c |
    tr -d ' ')" \
    'ds-report: the report was not sent: HTTP 403: No, thanks 188' \
    'the start of what the site said is shown, on one line'

# collect, from start to finish.

SERVE=$tmp/serve
MATUKU_OUT=$tmp/out
MATUKU_REPORT=$tmp/ds-report.py
export SERVE MATUKU_OUT MATUKU_REPORT
mkdir "$SERVE" "$MATUKU_OUT"
secret=$(cat "$tmp/new")

gzip -c <"$tmp/example" >"$SERVE/example.zone.gz"
gzip -c <"$tmp/example" | dd bs=100 count=1 2>/dev/null >"$SERVE/cut.zone.gz"
cp "$SERVE/example.zone.gz" "$SERVE/dropped.zone.gz"
echo 18 >"$SERVE/dropped.zone.exit"

# result NUMBER KEY ...: from that post.
result()
{
  cp "$posted/$1" "$tmp/report" 2>/dev/null || : >"$tmp/report"
  shift
  value "$@"
}

base=https://czds.example/czds/downloads
PATH=$top/tests/stubs:$PATH TOKEN=abc.DEF-123 REPORT_TOKEN=$secret \
    ZONES_0="example=$base/example.zone missing=$base/missing.zone" \
    ZONES_1="cut=$base/cut.zone ../evil=$base/example.zone" \
    ZONES_2="dropped=$base/dropped.zone" \
    ZONES_4="unread=$base/example.zone" $sh container/collect 2>"$tmp/errors"
is "$?" 0 'collect succeeds'
is "$(cat "$tmp/errors")" 'collect: a zone name that is not a TLD' \
    'a zone name that is not a TLD is refused'
is "$(result 1 zone ok delegations) $(cp "$posted/1" "$tmp/report"
    pairs | sed -n 1p)" '"example." true 4 8/2=1 "dup.example."' \
    'a zone read whole is reported on, with names to look up'
is "$(result 2 zone error)" \
    '"missing." "the download failed: curl 22, HTTP 404"' \
    'a zone that cannot be had says why'
is "$(result 3 zone error | sed 's/[1-9][0-9]*"/bad"/')" \
    '"cut." "the file did not unpack: gzip bad"' \
    'a gzip file cut short is noticed'
is "$(result 4 zone error)" \
    '"dropped." "the download failed: curl 18, HTTP 200"' \
    'a transfer that failed is noticed even if its bytes unpack'
is "$(cat "$posted/1.auth")" "Bearer $secret" "the run's token is used"
is "$(posts)" 4 'and every zone is reported on once'

is "$(cat "$SERVE/config")" 'header = "Authorization: Bearer abc.DEF-123"' \
    'the token reaches curl on standard input'
is "$(grep -c -e abc.DEF-123 -e "$secret" "$SERVE/args"
    cat "$SERVE/leaked" 2>/dev/null)" 0 \
    'no token is in arguments or the environment'
is "$(ls "$MATUKU_OUT")" '' 'nothing is left behind'

PATH=$top/tests/stubs:$PATH REPORT_TOKEN=$secret TOKEN='abc"
url = "x' ZONES_0="example=$base/example.zone" \
    $sh container/collect 2>"$tmp/errors"
is "$? $(cat "$tmp/errors")" '1 collect: the token has characters no token has' \
    'a token that could change what curl does is refused'

PATH=$top/tests/stubs:$PATH REPORT_TOKEN=$secret \
    ZONES_0="example=$base/example.zone" $sh container/collect 2>"$tmp/errors"
is "$? $(cat "$tmp/errors")" '1 collect: no token for the zones from CZDS' \
    'zones from CZDS need a token'

PATH=$top/tests/stubs:$PATH TOKEN=abc ZONES_0="example=$base/example.zone" \
    $sh container/collect 2>"$tmp/errors"
is "$? $(cat "$tmp/errors") $(posts)" '1 collect: no token to report with 0' \
    'nothing is read that could not be reported'

# Zone transfers.

{ zone; soa example.; } >"$SERVE/example@192.0.2.2"
soa short. >"$SERVE/short@192.0.2.1"
record one.short. ns ns1.example.net. >>"$SERVE/short@192.0.2.1"
{ cat "$SERVE/short@192.0.2.1"; soa short.; } >"$SERVE/short@192.0.2.2"
zone | sed 's/example\./broken./g' >"$SERVE/broken@192.0.2.1"
echo 1 >"$SERVE/broken@192.0.2.1.exit"
{ soa ch.; record one.ch. ns ns1.example.net.; soa ch.; } >"$SERVE/ch@192.0.2.1"
{
  soa .
  record . ns a.root-servers.net.
  record example. ns ns.example.
  record example. ds "1 13 2 $digest"
  soa .
} >"$SERVE/.@192.0.2.1"

PATH=$top/tests/stubs:$PATH REPORT_TOKEN=$secret \
    TRANSFERS='.|192.0.2.1| ch|192.0.2.1|' $sh container/collect 2>"$tmp/errors"
is "$? $(cat "$tmp/errors")" '0 ' 'transfers alone need no token from CZDS'
is "$(result 1 zone delegations signed soas)" '"." 1 1 2' \
    'the root zone is read, and is not its own delegation'
is "$(result 2 zone delegations)" '"ch." 1' 'ch is a zone, not the class CHAOS'
posts >/dev/null

PATH=$top/tests/stubs:$PATH TOKEN=abc ZONES_0="example=$base/example.zone" \
    REPORT_TOKEN=$secret BELOW='bare.example two.example' \
    TRANSFERS='.|192.0.2.1| example|192.0.2.1,192.0.2.2|hmac-sha512:k:c2VjcmV0
broken|192.0.2.1| none|192.0.2.1,192.0.2.3| short|192.0.2.1,192.0.2.2| ../x|192.0.2.1| a|-k;x|' \
    $sh container/collect 2>"$tmp/errors"
is "$?" 0 'collect with transfers succeeds'
is "$(for i in 1 2 3 4 5 6 7 8 9 10
do
  result "$i" zone error
  echo
done)" '"example."
"."
"example." "the transfer failed: kdig 1"
"example."
"broken." "the transfer failed: kdig 1"
"none." "the transfer failed: kdig 1"
"none." "the transfer failed: kdig 1"
"short."
"short."' "each server is asked in turn, after CZDS's zones"
is "$(result 8 last_type) $(result 9 last_type)" '"NS" "SOA"' \
    'the second server is asked if the first stops short without failing'
is "$(cat "$tmp/errors")" 'collect: a zone name that is not a TLD
collect: a server that is not a name or an address' \
    'transfers that make no sense are refused'
is "$(result 1 delegations) $(result 4 delegations)" '2 2' \
    'the zones below are left out, however the zone is read'
is "$(cat "$SERVE/key")" 'hmac-sha512:k:c2VjcmV0' 'the key reaches kdig in a file'
is "$(grep -c c2VjcmV0 "$SERVE/kdig-args"; grep -c -e '-k' "$SERVE/kdig-args"
    cat "$SERVE/leaked" 2>/dev/null)" "$(printf '0\n2')" \
    'the key is not in arguments or the environment, nor used for other zones'
is "$(ls "$MATUKU_OUT")" '' 'the key is not left behind'

echo "1..$n"
[ "$failed" -eq 0 ]

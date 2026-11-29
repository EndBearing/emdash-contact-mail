#!/usr/bin/env bash
# 最新の EmDash で新しいサイトを作り、このプラグインと Astro の部品を入れて、
# ビルド・起動・/contact の表示・送信の窓口の入力チェックまでを確かめる。
# Creates a fresh EmDash site on the latest release, installs this package,
# builds it, starts it and checks the form page and the send route.
#
#   bash scripts/smoke-site.sh            # EmDash の最新版
#   EMDASH_VERSION=1.6.0 bash scripts/smoke-site.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EMDASH_VERSION="${EMDASH_VERSION:-latest}"
PORT="${SMOKE_PORT:-4399}"
WORK="$(mktemp -d)"
DEV_PID=""
cleanup() {
	if [ -n "$DEV_PID" ]; then kill "$DEV_PID" 2>/dev/null || true; fi
	if [ -d "$WORK/site" ]; then (cd "$WORK/site" && npx astro dev stop >/dev/null 2>&1) || true; fi
	rm -rf "$WORK"
}
trap cleanup EXIT

echo "::group::パッケージを作る"
cd "$ROOT"
npm run build
TARBALL="$(npm pack --silent --pack-destination "$WORK" | tail -1)"
echo "::endgroup::"

echo "::group::EmDash $EMDASH_VERSION のサイトを作る"
cd "$WORK"
npx -y "create-emdash@$EMDASH_VERSION" site --template node:starter --platform node --pm npm --install --yes
cd site
npm install --no-audit --no-fund "emdash@$EMDASH_VERSION" @emdash-cms/sandbox-workerd@latest "$WORK/$TARBALL"
echo "EmDash $(node -p "require('./node_modules/emdash/package.json').version") / Astro $(node -p "require('./node_modules/astro/package.json').version")"
echo "::endgroup::"

echo "::group::設定に 1 行足す"
node - <<'JS'
const fs = require("node:fs");
let s = fs.readFileSync("astro.config.mjs", "utf8");
s = s.replace('import { sqlite } from "emdash/db";', 'import { sqlite } from "emdash/db";\nimport contactMailPlugin from "emdash-contact-mail";\nimport contactMail from "emdash-contact-mail/astro";');
s = s.replace(/(baseUrl: "\/_emdash\/api\/media\/file",\s*\}\),)/, '$1\n\t\t\tsandboxed: [contactMailPlugin],\n\t\t\tsandboxRunner: "@emdash-cms/sandbox-workerd/sandbox",');
s = s.replace(/\n\t\],\n\tdevToolbar/, "\n\t\tcontactMail(),\n\t],\n\tdevToolbar");
if (!s.includes("contactMail()") || !s.includes("sandboxed: [contactMailPlugin]")) {
	console.error(s);
	throw new Error("astro.config.mjs の書き換えに失敗しました");
}
fs.writeFileSync("astro.config.mjs", s);
JS
echo "::endgroup::"

echo "::group::ビルド"
npx astro build
echo "::endgroup::"

echo "::group::起動して確かめる"
npx astro dev --port "$PORT" > "$WORK/dev.log" 2>&1 &
DEV_PID=$!
for _ in $(seq 1 120); do
	code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/" || true)"
	[ "$code" != "000" ] && break
	sleep 1
done
curl -s -o /dev/null "http://localhost:$PORT/_emdash/api/setup/dev-bypass?content=0"

fail() { echo "NG: $*" >&2; cat "$WORK/dev.log" >&2 || true; exit 1; }

paths="$(curl -s "http://localhost:$PORT/_emdash/api/plugins/contact-mail/paths")"
echo "paths: $paths"
echo "$paths" | grep -q '"/contact"' || fail "paths にフォームの URL がない"

page="$(curl -s "http://localhost:$PORT/contact")"
echo "$page" | grep -q 'data-contact' || fail "/contact にフォームが出ない"
echo "$page" | grep -q 'data-api="/_emdash/api/plugins/contact-mail"' || fail "/contact のプラグイン ID が違う"

missing="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/no-such-page-$RANDOM")"
[ "$missing" = "404" ] || fail "フォームのない URL が 404 にならない（$missing）"

form_id="$(echo "$page" | grep -o 'data-form="[^"]*"' | head -1 | cut -d'"' -f2)"
send="$(curl -s -X POST -H 'Content-Type: application/json' \
	-d "{\"form\":\"$form_id\",\"values\":{\"name\":\"\",\"email\":\"bad\",\"message\":\"\"},\"token\":\"t\"}" \
	"http://localhost:$PORT/_emdash/api/plugins/contact-mail/send")"
echo "send: $send"
echo "$send" | grep -q '"fields"' || fail "送信の窓口が入力チェックを返さない"
echo "::endgroup::"

echo "OK: EmDash $(node -p "require('./node_modules/emdash/package.json').version") で動きました"

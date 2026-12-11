#!/usr/bin/env bash
# Smoke test of the built app against the stand-in Webflow and Supertext APIs
# (CI runs it; locally: npm run build && bash scripts/smoke.sh).
# Connects the sample site through OAuth, saves the settings, translates a page (Classic API, v1)
# and a CMS item (platform API, v2) from the app and checks what the stand-in Webflow received,
# then exports and imports a translation file.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
jar="$work/cookies"
app=http://127.0.0.1:8080
wf=http://127.0.0.1:8766
site=64f0c0ffee0000000000a001
page=ba9e00000000000000000002
item=c01100000000000000000001_17e000000000000000000002
cleanup() { kill $(jobs -p) 2>/dev/null || true; }
trap cleanup EXIT

# One process (not npx tsx, whose child would outlive the cleanup).
node --import tsx tests/standin/server.ts > "$work/standin.log" 2>&1 &
WEBFLOW_CLIENT_ID=ci WEBFLOW_CLIENT_SECRET=ci-secret WEBFLOW_APP_BASE=$wf WEBFLOW_API_BASE=$wf \
SUPERTEXT_API_ENDPOINT=http://127.0.0.1:8765/v1/ SUPERTEXT_API_KEY=ci-key SUPERTEXT_API_V2_ENDPOINT=http://127.0.0.1:8767/v1/ SUPERTEXT_API_KEY_V2=st_live_ci-key SUPERTEXT_API_KEY_ACCOUNT=$site SUPERTEXT_REPORT_URL=http://127.0.0.1:8765/report \
APP_URL=$app SESSION_SECRET=ci-session PORT=8080 \
  node dist/server.js > "$work/app.log" 2>&1 &
for i in $(seq 1 30); do curl -fs $app/health > /dev/null && curl -s -o /dev/null $wf/v2/token/introspect && break; sleep 1; done

fail() { echo "FAILED: $1"; echo '--- app.log'; cat "$work/app.log"; echo '--- standin.log'; cat "$work/standin.log"; exit 1; }

start=$(curl -fs -c "$jar" -b "$jar" $app/)
grep -q 'Connect Webflow' <<< "$start" || fail 'connect page'
curl -fs -L -c "$jar" -b "$jar" -o /dev/null $app/oauth/start || fail 'OAuth flow'
settings=$(curl -fs -c "$jar" -b "$jar" $app/settings)
grep -q 'Swiss Chocolate Co.' <<< "$settings" || fail 'settings page after connecting'
csrf=$(grep -o 'data-csrf="[^"]*"' <<< "$settings" | head -1 | sed -E 's/data-csrf="([^"]*)"/\1/')
curl -fs -c "$jar" -b "$jar" -o /dev/null -X POST $app/settings \
  --data-urlencode "csrf=$csrf" -d classicApi=1 -d target=de-ch -d target=fr-ch -d tone=default -d versionReports=1 || fail 'saving settings'
curl -fs -o /dev/null $app/static/app.js || fail 'static files'

list=$(curl -fs -c "$jar" -b "$jar" "$app/?kind=page")
grep -q 'About us' <<< "$list" || fail 'page list'

run_job() { # kind itemId
  local job status
  job=$(curl -fs -c "$jar" -b "$jar" -X POST $app/api/jobs -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
    -d "{\"kind\":\"$1\",\"itemIds\":[\"$2\"],\"languages\":[\"de-ch\",\"fr-ch\"]}" | sed -E 's/.*"id":"([^"]+)".*/\1/')
  for i in $(seq 1 30); do
    status=$(curl -fs -c "$jar" -b "$jar" "$app/api/jobs/$job")
    grep -q '"status":"running"' <<< "$status" || break
    sleep 1
  done
  grep -q 'Done: 2 created, 0 updated, 0 kept, 0 failed.' <<< "$status" || fail "$1 job: $status"
}
# The Classic API (API v1, the default) for the page.
run_job page $page
# The platform API (API v2, Classic API unticked) for the CMS item.
curl -fs -c "$jar" -b "$jar" -o /dev/null -X POST $app/settings \
  --data-urlencode "csrf=$csrf" -d target=de-ch -d target=fr-ch -d tone=default -d versionReports=1 || fail 'saving the platform API'
run_job cms-item $item

# Look at what the stand-in Webflow has now, with a token of our own.
code=$(curl -fs -o /dev/null -w '%{redirect_url}' "$wf/oauth/authorize?redirect_uri=http://x/cb&state=s" | sed -E 's/.*code=([^&]+).*/\1/')
token=$(curl -fs -X POST $wf/oauth/access_token -H 'Content-Type: application/json' \
  -d "{\"client_id\":\"ci\",\"client_secret\":\"x\",\"code\":\"$code\",\"grant_type\":\"authorization_code\"}" | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
get() { curl -fs "$wf/v2$1" -H "Authorization: Bearer $token"; }
grep -q 'Über uns' <<< "$(get "/pages/$page?localeId=10c000000000000000000002")" || fail 'German page title in Webflow'
grep -q 'Unsere Geschichte' <<< "$(get "/pages/$page/dom?localeId=10c000000000000000000002")" || fail 'German page text in Webflow'
grep -q 'D’où vient notre cacao' <<< "$(get "/collections/c01100000000000000000001/items/17e000000000000000000002?cmsLocaleId=c10c00000000000000000003")" || fail 'French CMS variant in Webflow'

# Translation files: export the contact page as XLIFF, "translate" it, import it (no Supertext call).
curl -fs -c "$jar" -b "$jar" -X POST $app/api/export -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
  -d '{"kind":"page","itemId":"ba9e00000000000000000003","languages":["de-ch"],"format":"xliff"}' -o "$work/export.xlf" || fail 'export for translation'
node -e "const fs=require('fs');const x=fs.readFileSync(process.argv[1],'utf8');fs.writeFileSync(process.argv[2],x.replace(/<source>([\s\S]*?)<\/source>/g,(a,s)=>a+'<target>DE '+s+'</target>'))" "$work/export.xlf" "$work/translated.xlf"
imported=$(curl -fs -c "$jar" -b "$jar" -X POST $app/import -F "csrf=$csrf" -F overwrite=1 -F "file=@$work/translated.xlf") || fail 'import translation'
grep -q 'Translated' <<< "$imported" || fail "import summary: $imported"
grep -q 'DE Contact' <<< "$(get "/pages/ba9e00000000000000000003?localeId=10c000000000000000000002")" || fail 'imported page in Webflow'

status=$(curl -s -o /dev/null -w '%{http_code}' -X POST $app/api/jobs -H 'Content-Type: application/json' -d '{}')
[ "$status" = "401" ] || fail "API without a session answered $status"
echo 'Smoke test passed.'

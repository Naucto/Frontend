#!/bin/sh
# Writes /config.json from APP_* environment variables so the same image serves every environment.
set -e
OUT=/usr/share/nginx/html/config.json
# nginx serves a precompressed twin in preference to the file itself, so one left from an older
# build shadows everything written below and the configuration never reaches a browser.
rm -f "$OUT.gz"
json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
cat > "$OUT" <<JSON
{
  "apiUrl": "$(json_escape "${APP_API_URL:-}")",
  "mcpUrl": "$(json_escape "${APP_MCP_URL:-}")",
  "google": { "clientId": "$(json_escape "${APP_GOOGLE_CLIENT_ID:-}")", "redirectUri": "$(json_escape "${APP_GOOGLE_REDIRECT_URI:-}")" },
  "github": { "clientId": "$(json_escape "${APP_GITHUB_CLIENT_ID:-}")", "redirectUri": "$(json_escape "${APP_GITHUB_REDIRECT_URI:-}")" },
  "microsoft": { "clientId": "$(json_escape "${APP_MICROSOFT_CLIENT_ID:-}")", "tenantId": "$(json_escape "${APP_MICROSOFT_TENANT_ID:-common}")", "redirectUri": "$(json_escape "${APP_MICROSOFT_REDIRECT_URI:-}")" },
  "docsEnabled": true
}
JSON
echo "runtime config: apiUrl=${APP_API_URL:-<empty>}"

# robots.txt and sitemap.xml name the public address, which only the deployment knows. Without
# APP_SITE_URL the site is crawled as it is found and no sitemap is served.
HTML=/usr/share/nginx/html
SITE="${APP_SITE_URL%/}"
{
  printf 'User-agent: *\nDisallow: /oauth/\nDisallow: /edit/\n'
  if [ -n "$SITE" ]; then
    printf '\nSitemap: %s/sitemap.xml\n' "$SITE"
  fi
} > "$HTML/robots.txt"
rm -f "$HTML/sitemap.xml"
if [ -n "$SITE" ]; then
  {
    printf '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    for path in / /hub /learn /collections /privacy; do
      printf '  <url><loc>%s%s</loc></url>\n' "$SITE" "$path"
    done
    # Every doc page is a page of /learn. Slugs are plain path segments, never escaped JSON.
    grep -o '{"slug":"[^"]*"' "$HTML/docs/index.json" | sed 's/^{"slug":"//; s/"$//' | grep -vx index |
      while read -r slug; do
        printf '  <url><loc>%s/learn/%s</loc></url>\n' "$SITE" "$slug"
      done
    printf '</urlset>\n'
  } > "$HTML/sitemap.xml"
fi
echo "robots.txt written; sitemap: ${SITE:-<none, APP_SITE_URL is empty>}"

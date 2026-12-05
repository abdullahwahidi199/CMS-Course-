# Education Management System: domain and deployment configuration

The web application is Django 5.2 / Django REST Framework / Simple JWT in
`backend/back_end` and React 19 / React Router 7 / Vite 6 in `frontend/front_end`.
Both `edu.asanlink.com` and `courses.asanlink.com` serve the same frontend build,
Django process, selected database, API endpoints, accounts, roles, and tenant records.
The existing workflow uses SQLite locally and the commented PostgreSQL configuration
on the server. Hostname does not select a database or institution, or change business behavior.

The current public entry point is `http://185.197.249.94:8002`. This preparation
changes project files only. It does not edit a VPS, DNS, an installed Nginx config,
certificates, existing `.env` files, the database, or running production services.
The separate, ignored `mobile-app-clean` project is outside this web deployment.

## Configuration files

- `backend/back_end/back_end/settings.py` remains the single Django settings module.
  It loads `backend/back_end/.env` without overriding process/service variables,
  then obtains domain/security values from `back_end/domain_config.py`.
- `backend/back_end/.env.example` documents backend deployment values.
- `frontend/front_end/.env.example` documents public Vite settings.
- `deploy/education-nginx.conf.example` is an uninstalled HTTP bootstrap template.
- `frontend/front_end/src/api/config.js` normalizes `VITE_API_URL`, defaulting to
  `/api/`. The shared Axios client handles Bearer JWTs, token refresh, and CSRF
  header names. Uploads and downloads continue through this client.

Never overwrite an existing `.env`. Merge the needed values into its existing
service environment. Keep private `.env`, `.env.local`, and `.env.production*`
files out of Git. Example files contain no credentials. Every `VITE_*` value is
public and becomes part of the frontend build.

## Files changed for domain readiness

| Files | Purpose |
| --- | --- |
| `.gitignore` | Ignore private environment variants while retaining public examples. |
| `backend/back_end/.env.example`, `frontend/front_end/.env.example` | Document backend and frontend deployment values. |
| `backend/back_end/back_end/settings.py`, `backend/back_end/back_end/domain_config.py` | Environment parsing, host/origin restrictions, cookies, proxy handling, static root, JWT blacklist app. |
| `backend/back_end/app/auth_views.py`, `backend/back_end/app/services/frontend_urls.py` | Canonical account/reset links without request-host dependence. |
| `backend/back_end/app/test_domain_configuration.py` | Domain, security middleware, and authentication regression checks. |
| `frontend/front_end/src/api/config.js`, `frontend/front_end/src/api/axiosInstance.js` | Shared API base, CSRF names, and reliable JWT refresh. |
| `frontend/front_end/src/api/config.test.js`, `frontend/front_end/src/api/axiosInstance.test.js` | API/media/proxy and authentication regression checks. |
| `frontend/front_end/src/AuthProvider.jsx` | Use the shared safe token reader. |
| `frontend/front_end/src/utils/mediaUrl.js`, `frontend/front_end/src/components/events.jsx`, `frontend/front_end/src/components/otherStaff.jsx` | Resolve media through configured backend or current origin. |
| `frontend/front_end/src/components/ResetPasswordPage.jsx`, `frontend/front_end/src/App.jsx` | Handle the canonical reset link using the existing reset API. |
| `frontend/front_end/vite.config.js`, `frontend/front_end/package.json` | Local proxy and repeatable frontend test command. |
| `deploy/education-nginx.conf.example`, `frontend/front_end/README.md` | Future deployment reference and instructions. |

## Backend production environment

```dotenv
DJANGO_ENV=production
DJANGO_DEBUG=False
DJANGO_ALLOWED_HOSTS=edu.asanlink.com,courses.asanlink.com
FRONTEND_URL=https://edu.asanlink.com
FRONTEND_ORIGINS=https://edu.asanlink.com,https://courses.asanlink.com
CORS_ALLOWED_ORIGINS=https://edu.asanlink.com,https://courses.asanlink.com
CSRF_TRUSTED_ORIGINS=https://edu.asanlink.com,https://courses.asanlink.com
DJANGO_TRUST_PROXY_HEADERS=False
DJANGO_SECURE_SSL_REDIRECT=False
DJANGO_SECURE_HSTS_SECONDS=0
```

Also supply `DJANGO_SECRET_KEY` privately, using at least 50 random characters.
`SECRET_KEY` is accepted as an existing environment alias. Existing strong private
keys can be retained. The previously hardcoded development key is deliberately
rejected in production: replace it with a private key during deployment, which
requires users with old sessions/JWTs to sign in again. Existing production `.env`
values are not overwritten by this task. No real key belongs in this document or
in an example file. A key can be generated on the VPS with:

```sh
python -c 'from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())'
```

Production refuses debug mode, a missing/weak key, wildcard hosts/origins, and
malformed origins. Hosts have no schemes or ports; origins include `https://`.
`FRONTEND_ORIGINS` supplies CORS/CSRF defaults if their specific variables are
omitted. Explicit localhost origins are development defaults only. CORS permits
Bearer API calls from the two listed origins; cross-origin cookie credentials
are disabled. Session and CSRF cookies stay host-only and SameSite=Lax, with
Secure cookies in production. CSRF middleware and all current DRF authentication
and permission classes remain active.

`FRONTEND_URL` controls generated account links, not navigation redirects. Reset
links now use `/auth/reset-password#uid=...&token=...` on that origin; the fragment
keeps the token out of the HTTP request URL. The new page submits to the existing
password-reset API. Public-site canonical tags and sitemaps continue to use the
incoming hostname. There are no existing email verification or invitation flows.

The existing forgot-password API still returns reset credentials in its JSON
response for compatibility. It does not send email. An authenticated recovery or
mail-delivery workflow is a separate requirement before exposing self-service
password recovery publicly; this change does not claim to provide it.

During a staged IP-based rollout, append the old server IP to
`DJANGO_ALLOWED_HOSTS` in the existing environment if it must remain reachable.
Remove that allowance after the proxy is ready. The old IP is absent from
application source; this document records it only for the migration.

## Frontend build and local development

A single production artifact works on both domains:

```sh
cd /srv/attendence-website/frontend/front_end
npm ci
VITE_API_URL=/api/ npm run build
```

Replace `/srv/attendence-website` with the existing checkout location. The process
variable overrides a shared development `.env`; this is important because the
existing local `.env` contains a localhost API URL and was deliberately left
untouched. Alternatively, merge `VITE_API_URL=/api/` into
`.env.production.local`. Never build production with a localhost or public-IP API
base. An explicit HTTPS API URL remains supported for deployments that actually
need cross-origin requests. No frontend variable restricts the current hostname
or automatically redirects between these domains.

For local development:

```sh
cd /path/to/attendence-website/backend/back_end
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```

In another terminal:

```sh
cd /path/to/attendence-website/frontend/front_end
npm run dev
```

Without backend environment overrides, development uses explicit local hosts and
origins, debug mode, and non-Secure local cookies. Set
`FRONTEND_URL=http://localhost:5173` for local reset links. The Vite development
proxy forwards `/api` and `/media` to `VITE_DEV_PROXY_TARGET`, defaulting to
`http://127.0.0.1:8000`. An existing absolute local `VITE_API_URL` still works with
the explicit development CORS origins. `npm run preview` previews static output;
it is not the production API server and does not provide the development proxy.

Browser token storage is isolated per hostname. Users can sign in with the same
accounts on either domain; automatic shared browser sessions are not introduced.

## Existing PostgreSQL server workflow

The commented PostgreSQL block is retained in `backend/back_end/back_end/settings.py`.
For the server, uncomment that block and comment out the SQLite block, as before.
Set `DB_NAME`, `DB_USER`, and `DB_PASSWORD` to the existing server values privately
in `backend/back_end/.env` or the application service environment. `DB_HOST` defaults
to `localhost` and `DB_PORT` defaults to `5432`; override them if your server differs.
The example file documents these values without storing real credentials.

Keep using the existing PostgreSQL database. Select the server configuration before
running any deployment migration, so the migrations target that database. Local
SQLite remains active until you make the same manual switch used previously.

## JWT migration prerequisite

The existing settings already enabled refresh rotation and blacklisting, but the
blacklist Django app was missing, causing refresh failures. The matching
`rest_framework_simplejwt.token_blacklist` app is now enabled. Its migrations must
run against the existing database before deploying this backend:

```sh
cd /srv/attendence-website/backend/back_end
python manage.py migrate
python manage.py collectstatic --noinput
python manage.py check
```

Back up the existing database as part of the normal deployment process first.
No new application database or institution records are created. Access tokens last
30 minutes, allowing renewal within the existing one-day refresh-token window.
Refresh tokens rotate on use and previously used or logged-out refresh tokens are
blacklisted. The existing authentication order and session CSRF checks are preserved.

The frontend shares refresh requests, reuses a token already renewed by another
request, and uses browser locks where available to coordinate remembered sessions
between tabs. Temporary network/server failures preserve the saved session; invalid
refresh tokens end it once. Login and logout requests do not trigger token renewal.
Logout clears local state immediately and revokes the supplied refresh token even
when its access token has expired. In-flight requests cannot restore a signed-out
session or overwrite a newer login. Session restoration offers a retry during
temporary outages and resumes when the connection returns.

On an existing local database, `python manage.py migrate token_blacklist --noinput`
applies only the required JWT migrations. Deployment still needs the usual migration
and backend restart. Schedule `python manage.py flushexpiredtokens` daily later if
token records need routine cleanup; no scheduler is changed by this task.

## Next stage: Nginx and HTTPS (manual; not executed here)

1. Verify both domains resolve to the intended VPS. Preserve the existing checkout,
   database, application service, and port 8002. The VPS OS and service name are
   not stored in this repository. Install Nginx and Certbot's Nginx plugin for that
   OS if they are not already present.
2. Merge the production environment above, supply the private key, run the JWT
   migrations, collect static files, and build the frontend once as shown above.
3. When ready to switch traffic to Nginx, change the existing application service's
   bind address to `127.0.0.1:8002`, keeping its current port and single process
   deployment. If that service uses the already-listed Gunicorn dependency, its
   application command is:

   ```sh
   gunicorn back_end.wsgi:application --bind 127.0.0.1:8002
   ```

   Use the existing supervisor/service; do not launch a duplicate backend.
4. Review `deploy/education-nginx.conf.example`, replace `__APP_ROOT__`, and merge it
   into the existing Nginx site configuration, keeping unrelated sites intact.
   A new site on Debian/Ubuntu can be prepared with the following commands only
   if the `education` site name is unused:

   ```sh
   cd /srv/attendence-website
   sed 's|__APP_ROOT__|/srv/attendence-website|g' deploy/education-nginx.conf.example | sudo tee /etc/nginx/sites-available/education >/dev/null
   sudo ln -s /etc/nginx/sites-available/education /etc/nginx/sites-enabled/education
   sudo nginx -t
   sudo systemctl reload nginx
   ```

   This template serves one `dist` directory for both server names, proxies `/api/`
   to the unchanged backend port, and serves `/media/` and collected `/static/`.
   It also handles the existing route overlap: React's `/admin/dashboard` and
   descendants use the SPA fallback, while Django's remaining `/admin/` routes
   reach Django. Generic `/admin/` proxy rules alone would break frontend reloads.
   Nginx must be able to read the build, static, and media directories. Keep an
   appropriate default server for unrelated/unknown hostnames.
5. After the HTTP site is reachable for both names, obtain one certificate covering
   both names and install HTTPS with the existing Nginx plugin:

   ```sh
   sudo certbot --nginx --cert-name edu.asanlink.com -d edu.asanlink.com -d courses.asanlink.com --redirect
   sudo nginx -t
   sudo systemctl reload nginx
   sudo certbot renew --dry-run
   ```

   HTTP-to-HTTPS redirects must preserve `$host`. Do not add a redirect from the
   secondary domain to the primary. Nginx must overwrite `Host`,
   `X-Forwarded-Proto`, and forwarding headers as shown; do not add wildcard CORS
   headers in Nginx.
6. Once HTTPS and loopback-only binding are verified, set:

   ```dotenv
   DJANGO_TRUST_PROXY_HEADERS=True
   DJANGO_SECURE_SSL_REDIRECT=True
   DJANGO_SECURE_HSTS_SECONDS=3600
   ```

   Apply these values through the existing application service during that planned
   deployment. Do not trust proxy headers while port 8002 is publicly reachable.
   HSTS starts disabled deliberately; increase it only after both HTTPS endpoints
   work. Subdomain-wide HSTS and preload are not enabled automatically.
7. Verify the result and remove the temporary public-IP host allowance. Ensure
   port 8002 is loopback-only and is not opened publicly by firewall rules:

   ```sh
   ss -ltnp | grep ':8002'
   curl -I http://edu.asanlink.com/
   curl -I http://courses.asanlink.com/
   curl -I https://edu.asanlink.com/admin/dashboard
   curl -I https://courses.asanlink.com/admin/dashboard
   curl -i https://edu.asanlink.com/api/schema/
   curl -i https://courses.asanlink.com/api/schema/
   curl -i -X OPTIONS https://edu.asanlink.com/api/token/ -H 'Origin: https://courses.asanlink.com' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization,content-type'
   cd /srv/attendence-website/backend/back_end
   python manage.py check --deploy
   ```

   Run the final Python command from `backend/back_end` using the production service
   environment. Both HTTP redirects must retain their respective domain. Both SPA
   deep links should return the application, API JSON should work on both hosts,
   and the preflight should allow exactly the secondary HTTPS origin. In a browser,
   test sign-in, refresh after an expired access token, logout, an uploaded image,
   and a direct refresh on an admin, teacher, and student route on each hostname.

## Repair production image 404s

The supplied VPS configuration uses `/etc/nginx/sites-available/cms`, proxies
Django through `/run/cms.sock`, and serves the frontend from
`/var/www/cms_frontend`. The checkout is `/var/www/cms/CMS-Course-/`.
`deploy/cms.nginx.conf.example` preserves this configuration, including the
existing static alias, proxy settings, certificates and HTTP redirects. It
corrects the media alias and adds an explicit `/brand/` location.

Django's settings define `MEDIA_ROOT = BASE_DIR / 'media'`, so uploads belong
in `/var/www/cms/CMS-Course-/backend/back_end/media/`. The supplied Nginx alias
points to `/var/www/cms/media/` instead. Confirm the requested file exists in
the actual upload directory before applying the correction:

```sh
ls -l /var/www/cms/CMS-Course-/backend/back_end/media/logos/couch.jpg
```

If production overrides `MEDIA_ROOT`, use the existing backend virtualenv and
service environment to print its value instead of guessing:

```sh
cd /var/www/cms/CMS-Course-/backend/back_end
python manage.py shell -c 'from django.conf import settings; print(settings.MEDIA_ROOT)'
```

If `couch.jpg` is absent, locate it before changing directories:

```sh
find /var/www/cms -type f -name couch.jpg
```

A missing file must be restored from the upload backup or uploaded again in
Settings. Git and `collectstatic` do not transfer uploads. Preserve the existing
media directory across releases; changing Nginx does not recreate missing files.

Back up the active configuration and edit only this site:

```sh
sudo cp -a /etc/nginx/sites-available/cms /etc/nginx/sites-available/cms.before-media-fix.$(date +%Y%m%d-%H%M%S)
sudo nano /etc/nginx/sites-available/cms
```

In the existing **HTTPS** server block, replace the old `/media/` location with:

```nginx
location ^~ /media/ {
    alias /var/www/cms/CMS-Course-/backend/back_end/media/;
    autoindex off;
    add_header X-Content-Type-Options nosniff always;
}
```

Add this alongside it. It inherits the existing `/var/www/cms_frontend` root:

```nginx
location ^~ /brand/ {
    try_files $uri =404;
    add_header X-Content-Type-Options nosniff always;
}
```

Replace existing locations for these paths instead of adding duplicates. Keep
the other sites, current API socket, TLS settings and redirects intact. The
complete matching reference is `deploy/cms.nginx.conf.example`; this is not
the older HTTP bootstrap template using port 8002.

The branding SVG currently returns React HTML because the requested file is
missing from the deployed frontend or its routing is incorrect. Restore the
tracked branding directory without changing the running JS/CSS build:

```sh
sudo cp -a /var/www/cms/CMS-Course-/frontend/front_end/public/brand /var/www/cms_frontend/
ls -l /var/www/cms_frontend/brand/logo-horizontal-dark.svg
sudo nginx -t && sudo systemctl reload nginx
```

For future builds, copy the **entire** `frontend/front_end/dist/` output into
`/var/www/cms_frontend/`, including `brand/` and root icons, rather than copying
only `assets/` and `index.html`.

Nginx's worker account needs directory traversal and file read access, and the
backend needs write access for new uploads. If a file exists but is unreadable,
check each parent and test the worker's access (use its actual account if it
differs from Ubuntu's usual `www-data`):

```sh
namei -l /var/www/cms/CMS-Course-/backend/back_end/media/logos/couch.jpg
sudo -u www-data test -r /var/www/cms/CMS-Course-/backend/back_end/media/logos/couch.jpg
```

Verify both domains with the exact requested filename. A valid image needs
HTTP 200 and an image Content-Type; HTTP 200 with `text/html` is the SPA
fallback. A fresh query string can help distinguish cached failures:

```sh
curl -I 'https://edu.asanlink.com/media/logos/couch.jpg?verify=2'
curl -I 'https://courses.asanlink.com/media/logos/couch.jpg?verify=2'
curl -I 'https://edu.asanlink.com/brand/logo-horizontal-dark.svg?verify=2'
curl -I 'https://courses.asanlink.com/brand/logo-horizontal-dark.svg?verify=2'
```

The JPG should return `image/jpeg` and the SVG `image/svg+xml`. Purge those
exact image URLs from Cloudflare's cache if it still serves an old 404 or HTML
response after fixing the origin. Upload one new logo in Settings and confirm
its URL also loads, checking that Django and Nginx use the same directory.
Keep production `DEBUG=False`; Django's development media helper is not the
production file server.

## Project validation

```sh
cd backend/back_end
python manage.py test app
python manage.py check
python manage.py makemigrations --check --dry-run
cd ../../frontend/front_end
npm test
VITE_API_URL=/api/ npm run build
```

These tests use isolated test databases and simulated HTTP hosts. They cover both
hostnames, unknown-host rejection, CORS preflight, enforced CSRF, secure host-only
cookies, proxy HTTPS handling, canonical reset links, shared accounts/JWTs,
refresh rotation and logout revocation, request/media URL resolution, and local
Vite proxy behavior. The reference Nginx config still requires `nginx -t` on the
VPS. DNS, real certificates, real browser HTTPS, and service integration cannot be
validated without the later infrastructure stage.

Production `check --deploy` will warn about HTTPS redirect/HSTS until those
staged settings are enabled; Django can additionally recommend subdomain/preload
HSTS, which is intentionally not assumed here. The pre-existing SQLite
`Role` nulls-distinct constraint warning is unrelated to domain handling.

Relevant primary documentation: [Django proxy headers](https://docs.djangoproject.com/en/5.2/ref/settings/#secure-proxy-ssl-header),
[django-cors-headers](https://github.com/adamchainz/django-cors-headers#configuration),
[Vite environment precedence](https://v6.vite.dev/guide/env-and-mode),
[Simple JWT blacklist migrations](https://django-rest-framework-simplejwt.readthedocs.io/en/stable/blacklist_app.html),
[Nginx proxy headers](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header),
and [Certbot's Nginx plugin](https://eff-certbot.readthedocs.io/en/stable/using.html#nginx).

## AsanLink Edu brand assets

The original `asanlink-edu-brand` folder is the source kit and stays unchanged.
Production SVG logos live in `public/brand`; favicon, Apple touch, and Android
icons and `site.webmanifest` live in `public` so both custom domains and deep
routes resolve them from the same origin. No external font or logo service is
required; the supplied SVG wordmarks already contain outlined typography.

Use `src/components/shared/BrandLogo.jsx` for product logos. It follows the
application's resolved light/dark theme, preserves intrinsic proportions, and
uses the kit's 120px horizontal / 24px symbol minimums. A fixed dark surface can
request `appearance="dark"`; the print agreement uses the light-surface logo.
The original school name and uploaded school logo remain institution branding.
Customer fee receipts retain the institution's identity. Product names, asset
paths, and palette values are centralized in `src/brand.js`. Brand metadata runs
only on application routes so public institutions retain their custom SEO.
The manifest supplies app icons and identity; it does not add offline API caching
or a service worker.

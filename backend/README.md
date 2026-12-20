# Movie Room Secure Video Proxy API

A standalone Node.js + Express + TypeScript backend designed for your **Movie Room** website and **Android** application. It keeps all provider API keys and upstream media URLs strictly on the server, authenticates every user request, issues short-lived signed playback tickets, proxies authorized **HTTP Range** (MP4/WebM) and **HLS** (`.m3u8` + segments), and ships ready for an **Ubuntu VPS behind Cloudflare**.

## API Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Liveness probe |
| `GET` | `/ready` | Public | Readiness & configuration status |
| `POST` | `/api/auth/register` | Public (rate-limited) | Create account (scrypt password hashing) |
| `POST` | `/api/auth/login` | Public (rate-limited) | Sign in, returns Bearer `accessToken` + `refreshToken` |
| `POST` | `/api/auth/refresh` | Refresh token | Rotate refresh token & issue new access token |
| `POST` | `/api/auth/logout` | Public | Revoke refresh token |
| `GET` | `/api/auth/me` | Bearer token (local JWT or Firebase ID token) | Current user profile |
| `GET` | `/api/media/catalog` | Bearer token | Public metadata list (upstream `streamUrl` stripped) |
| `GET` | `/api/media/:mediaId` | Bearer token | Single item metadata |
| `POST` | `/api/media/authorize` | Bearer token | Issues short-lived signed playback ticket + proxy URL |
| `GET` | `/api/stream/proxy?ticket=...` | Signed ticket | Authorized HTTP Range streaming proxy (MP4/WebM) |
| `GET` | `/api/stream/hls?ticket=...` | Signed ticket | Authorized HLS manifest rewriter & segment proxy |

## Security Built In

- **Zero exposed secrets**: `PROVIDER_API_KEY`, `JWT_SECRET`, and `PLAYBACK_SIGNING_SECRET` exist only in server memory/environment.
- **No open proxy**: Callers cannot pass arbitrary URLs. `/api/media/authorize` resolves a registered `mediaId` on the server, checks `ALLOWED_MEDIA_HOSTS`, blocks private/loopback/metadata IPs (including DNS resolution & redirect hops), and signs a short-lived ticket.
- **Strict CORS**: Exact origin allowlist from `ALLOWED_ORIGINS` (no wildcard `*`). Non-browser Android requests with no `Origin` header are allowed and still require valid Bearer tokens.
- **Rate limiting**: Separate sliding-window limits for global API, auth routes, and video/HLS streaming.
- **Private caching**: Stream endpoints send `Cache-Control: private, no-store, no-transform` so Cloudflare never caches one user's authorized stream for another.
- **Redacted structured logging**: JSON logs automatically redact passwords, tokens, tickets, cookies, and API keys, and strip query strings from request paths.

---

## Ubuntu VPS Installation (Ubuntu 22.04 / 24.04)

### 1. Prepare server and firewall

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2

sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

### 2. Upload the `backend/` folder and configure `.env`

```bash
sudo mkdir -p /opt/movie-room-api
sudo chown -R $USER:$USER /opt/movie-room-api
# Copy the contents of backend/ into /opt/movie-room-api
cd /opt/movie-room-api

npm install
cp .env.example .env
mkdir -p data logs

# Generate strong secrets and append them to .env
echo "JWT_SECRET=$(openssl rand -hex 32)" >> .env
echo "PLAYBACK_SIGNING_SECRET=$(openssl rand -hex 32)" >> .env
chmod 600 .env
```

Edit `.env` to set your real domains and provider credentials:

```bash
nano .env
```

- `ALLOWED_ORIGINS=https://movieroom.yourdomain.com`
- `PUBLIC_BASE_URL=https://api.movieroom.yourdomain.com`
- `ALLOWED_MEDIA_HOSTS=cdn.yourdomain.com`
- `PROVIDER_BASE_URL=https://provider.yourdomain.com/api`
- `PROVIDER_API_KEY=<your-server-side-key>`
- Optional: `FIREBASE_PROJECT_ID=jumping-artwork-5k4jk` (to accept existing Firebase Auth ID tokens from your website and Android app)

If you use the local file catalog instead of `PROVIDER_BASE_URL`, copy `data/catalog.example.json` to `data/catalog.json` and fill in your authorized HTTPS media URLs.

### 3. Build and start with PM2

```bash
npm run build
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

Verify locally:

```bash
curl http://127.0.0.1:4000/health
curl http://127.0.0.1:4000/ready
```

---

## Nginx + Cloudflare Deployment

### Option A: Cloudflare DNS Proxy (Full Strict TLS) + Nginx

1. In Cloudflare DNS, add an `A` record for `api.movieroom.yourdomain.com` pointing to your VPS IP (Proxy **enabled** / orange cloud).
2. In Cloudflare **SSL/TLS**, set mode to **Full (strict)** and create a **Cloudflare Origin Certificate**, saving it to:
   - `/etc/ssl/certs/movie-room-origin.pem`
   - `/etc/ssl/private/movie-room-origin.key` (`chmod 600`)
3. Copy `nginx/movie-room-api.conf` to `/etc/nginx/sites-available/movie-room-api.conf`, update `server_name`, enable it, and reload:

```bash
sudo ln -s /etc/nginx/sites-available/movie-room-api.conf /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

4. In Cloudflare **Caching → Cache Rules**, ensure `/api/*` bypasses caching (our server also sends `Cache-Control: private, no-store, no-transform` on stream routes).
5. Note on `TRUST_PROXY_HOPS`: use `1` for Nginx (or `2` if Cloudflare + Nginx forward headers without `real_ip_header`).

### Option B: Cloudflare Tunnel (Zero Open Inbound Ports)

```bash
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt update && sudo apt install -y cloudflared
cloudflared tunnel login
cloudflared tunnel create movie-room-api
cloudflared tunnel route dns movie-room-api api.movieroom.yourdomain.com
cloudflared tunnel run --url http://127.0.0.1:4000 movie-room-api
```

### Option C: Cloudflare Worker Edge Gateway

Deploy the optional edge gateway in `cloudflare/worker.ts`:

```bash
npx wrangler secret put ORIGIN_API_URL   # e.g. https://origin-api.yourdomain.com
npx wrangler deploy
```

### Option D: Docker Deployment

```bash
docker build -t movie-room-api .
docker run -d --name movie-room-api \
  --restart unless-stopped \
  -p 127.0.0.1:4000:4000 \
  --env-file .env \
  -v $(pwd)/data:/app/data \
  movie-room-api
```

---

## Website & Android Client Integration

### Website (fetch + `<video>` / HLS.js)

```ts
// Keep accessToken in React/JS memory only (do not store in localStorage)
const authRes = await fetch('https://api.movieroom.yourdomain.com/api/media/authorize', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'X-Client-Platform': 'web',
  },
  body: JSON.stringify({ mediaId: 'sample-movie-1' }),
});
const { playbackUrl } = await authRes.json();
videoElement.src = playbackUrl; // Works natively with Range requests & HLS.js
```

### Android (Kotlin + Media3 / ExoPlayer)

1. Sign in via `POST /api/auth/login` (or send a Firebase ID token from Firebase Auth Android SDK).
2. Store tokens securely in **Android Keystore / EncryptedSharedPreferences**.
3. Call `POST /api/media/authorize` with `Authorization: Bearer <token>` and `X-Client-Platform: android`.
4. Pass the returned `playbackUrl` directly into `MediaItem.fromUri(playbackUrl)` in ExoPlayer — the short-lived signed `ticket` query parameter authorizes MP4 Range requests and every rewritten HLS playlist segment automatically.

> Note: Keep provider credentials strictly on the server, and ensure every upstream media URL you register in `catalog.json` or `PROVIDER_BASE_URL` is an authorized source you have permission to stream. Third-party CDNs that block datacenter IPs (such as HTTP 426 responses) will return the same status from any cloud VPS.

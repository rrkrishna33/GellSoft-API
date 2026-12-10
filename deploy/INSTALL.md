# Installing on the VPS

The VPS already has Node 22, PostgreSQL, Caddy and pm2 (used by IoT-api). Run these as an administrator.

## 1. DNS
In Cloudflare add an A record: name `iotapi`, address `194.238.22.63`, **DNS only** (grey cloud).

This is needed even though the name already resolves: a catch-all record answers for it through Cloudflare's
proxy, and the ESP32 does not trust Cloudflare's certificate. Check from any PC:
```
nslookup iotapi.gellsoft.com      # must show 194.238.22.63
```

## 2. Check the port is free
```bash
sudo ss -ltnp | grep 4100     # no output = free
```

## 3. Database
```bash
sudo -u postgres createuser --pwprompt gellsoft_api     # choose a long password (letters and digits)
sudo -u postgres createdb --owner=gellsoft_api gellsoft_api
sudo -u postgres psql -c "ALTER DATABASE gellsoft_api SET timezone TO 'Asia/Kolkata';"
```
The last line makes `recorded_at` Indian time.

## 4. Code
Push this project to a private GitHub repository first, then:
```bash
sudo git clone <your-repository-url> /opt/GellSoft-API
cd /opt/GellSoft-API
sudo npm install --omit=dev
sudo useradd --system --no-create-home --shell /usr/sbin/nologin gellsoftapi
sudo cp .env.example .env
sudo nano .env                 # put the database password in DATABASE_URL
sudo chown gellsoftapi:gellsoftapi .env && sudo chmod 600 .env
sudo -u gellsoftapi node --env-file=.env scripts/migrate.js
```

## 5. Start
```bash
sudo pm2 start ecosystem.config.cjs && sudo pm2 save
curl -s http://127.0.0.1:4100/health        # {"ok":true}
```

## 6. HTTPS
Append `deploy/Caddyfile.snippet` to `/etc/caddy/Caddyfile`, then:
```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -s https://iotapi.gellsoft.com/health
```

## 7. Register the ESP32 and send a test
```bash
cd /opt/GellSoft-API
sudo -u gellsoftapi node --env-file=.env scripts/device.js add ESP32-01
```
It prints the key once. Then:
```bash
curl -s -X POST https://iotapi.gellsoft.com/v1/production \
  -H 'Content-Type: application/json' -H 'x-api-key: <the key>' \
  -d '{"device_id":"ESP32-01","production_count":1}'
sudo -u postgres psql -d gellsoft_api -c "SELECT * FROM production ORDER BY id DESC LIMIT 5;"
```

## Updating later
```bash
cd /opt/GellSoft-API && sudo git pull && sudo npm install --omit=dev \
  && sudo -u gellsoftapi node --env-file=.env scripts/migrate.js && sudo pm2 restart gellsoft-api
```

## Dashboard
Choose a password of at least 12 letters and digits (`openssl rand -hex 12` makes one), then:
```bash
cd /opt/GellSoft-API
nano .env      # add:  DASHBOARD_USER=admin   and   DASHBOARD_PASSWORD=<your password>
pm2 restart gellsoft-api
```
Open `https://iotapi.gellsoft.com/dashboard` and sign in.

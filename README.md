# Célia & Baptiste — site de mariage

Site statique (HTML/CSS/JS) + petite API RSVP stockée en SQLite.
Aucune dépendance npm : Node 24 suffit (`node:sqlite` est intégré).

```
public/            site statique (index.html, css/, js/, img/)
server/server.js   sert public/ et expose l'API
data/rsvp.sqlite   base (créée au premier lancement, ignorée par git)
```

## Lancer

```bash
cp .env.example .env     # puis renseigner ADMIN_TOKEN (openssl rand -hex 24)
npm start                # http://127.0.0.1:3000
```

## API

| Route | Rôle |
|---|---|
| `POST /api/rsvp` | Crée une réponse. Corps JSON : `name` (requis), `email` (facultatif), `attending` (booléen), `guests` (1–10 si présent), `notes`, `message`. Renvoie `{ id, token }`. |
| `PUT /api/rsvp/:id` | Modifie sa propre réponse (en-tête `X-Edit-Token` reçu à la création ; conservé dans le navigateur pour « Modifier ma réponse »). |
| `GET /api/rsvps` · `/api/rsvps.csv` | Liste / export CSV. Exige `Authorization: Bearer <ADMIN_TOKEN>`. |
| `GET /api/health` | Sonde. |

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:3000/api/rsvps.csv -o rsvp.csv
```

Protections : validation et bornes côté serveur, requêtes SQL paramétrées, limite de 20 écritures/heure/IP,
champ piège anti-bot, en-têtes de sécurité (CSP…), export CSV neutralisé contre l'injection de formules.

## Déploiement

Derrière nginx/Caddy (HTTPS) : `HOST=127.0.0.1`, `TRUST_PROXY=1`, un service systemd ou PM2 lançant `node server/server.js`,
et sauvegarde régulière du fichier `.sqlite`.

## À compléter (placeholders du canevas)

Texte « Notre histoire », mots sur Arthur et Anna, horaires « À venir », hébergement, tenue, liste de mariage,
`[date limite]` (hero du RSVP + barre mobile) et `[email de contact]` (pied de page).

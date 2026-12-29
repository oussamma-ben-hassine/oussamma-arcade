# PulseStrike (`arcade.oussamma.tn`)

Jeu d'arcade multijoueur (cibles rapides & réflexes) avec **classement général partagé**, intégré au **SSO `oussamma.tn`** (OIDC PKCE).

## Modes de jeu
- **Sprint 30s** : 30 secondes pour enchaîner un maximum de cibles et de combos (`x1` à `x8`).
- **Classique 60s** : 60 secondes avec cibles **bonus dorées** (`+300 pts`, `+1s`) et **bombes** à éviter (`-200 pts`).
- **Survie** : 3 vies, vitesse progressive. Chaque cible ratée ou bombe coûte une vie.

## Stack Technique
- **Backend (`backend/`)** : Rust (`Axum 0.8` + `SQLite WAL`)
- **Frontend (`frontend/`)** : React 19 + TypeScript + Vite + Web Audio API (effets sonores procéduraux)
- **Déploiement** : Docker multi-stage (`Dockerfile`, `docker-compose.yml`) sur **Coolify** (`https://arcade.oussamma.tn`)

## Configuration SSO (`oussamma.tn`) & Coolify
1. Dans le backoffice `oussamma.tn`, crée un client OIDC avec l'URL de callback :
   - `https://arcade.oussamma.tn/api/auth/sso/oussamma/callback`
   (et éventuellement `https://arcade.oussamma.tn/callback`)
2. Renseigne sur Coolify les variables d'environnement :
   - `PORT=8101`
   - `PUBLIC_BASE_URL=https://arcade.oussamma.tn`
   - `OUSSAMMA_BASE_URL=https://oussamma.tn`
   - `JWT_SECRET` (clé >= 32 caractères)
   - `OUSSAMMA_SSO_CLIENT_ID`
   - `OUSSAMMA_SSO_CLIENT_SECRET`
   - `SUPERADMIN_EMAIL=oussama@oussamma.tn`
   - `ALLOW_DEV_SANDBOX=false` (en production)

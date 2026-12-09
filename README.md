# Updates Triage PWA

Lightweight, mobile-first Progressive Web App for reviewing Gmail **Updates** (`in:inbox category:updates`) from anywhere on 4G/5G via GitHub Pages (`https://dmhmca.github.io/daily-updates-triage/`).

## Features
- **Keep (`Read Updates`):** Applies flat top-level `Read Updates` label (auto-created if missing), marks as read, and archives out of Inbox.
- **Delete:** Moves to Gmail Trash (30-day reversible; zero permanent delete, zero Send capability).
- **Undo snackbar:** Reverses the last Keep or Delete in one tap.
- **Client-side Gmail OAuth:** Uses Google Identity Services (`gmail.modify` only) — zero email data ever touches GitHub.

## First-Time Setup
1. Create an empty GitHub repo `DMHMca/updates-triage` and set **Settings → Pages → Source: GitHub Actions**.
2. Push this repo:
   ```powershell
   git remote add origin https://github.com/DMHMca/updates-triage.git
   git push -u origin main
   ```
3. Open `https://dmhmca.github.io/updates-triage/` on your Pixel, tap **⚙ Settings**, paste your existing Google OAuth Client ID (same as Tri-Mail), and tap **Save & Sync**.

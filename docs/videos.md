# Help videos: how the seller adds them

Each screen of the shop program, and each important dialog (paying, closing the day, the versement,
the product form…), has a small button beside its title: **▶ Vidéo** once that screen has a video, **Aide** until then. It
opens a panel with the video, in **Darija** when there is one, and under it 3 to 6 short steps written
out. With no video, the panel is a written guide: the steps alone, and nothing about a missing video.

The recordings are yours. You put them on the shop's site, next to the program, in the folder
`videos/` (in this repository: `public/videos/`), and list them in `videos/videos.json`.

## 1. Record

- 30 to 90 seconds per screen, one screen per video. Film the screen (a screen recorder) and speak
  over it. Darija first; French, Arabic or English versions are optional.
- **Format: MP4, H.264 video, AAC sound, 720p (1280×720), under 15 MB.** About 1 Mbit/s is enough
  for a screen recording at 720p: a 90-second video is then about 12 MB. WebM (VP9) also works, but
  MP4 H.264 plays everywhere (old Windows tills, iPhones, Android).
- Put the "moov atom" at the start so the video starts before it is fully downloaded. With ffmpeg:

  ```
  ffmpeg -i recording.mov -vf scale=-2:720 -c:v libx264 -preset slow -crf 28 -maxrate 1000k -bufsize 2000k \
         -c:a aac -b:a 96k -movflags +faststart till.pay.darija.mp4
  ```

## 2. Name the file

Name it after the screen's id and the language: `<id>.<lang>.mp4`, for example `till.pay.darija.mp4`.
Allowed: letters, digits, `.`, `_`, `-`; it ends in `.mp4` or `.webm`; no folders, no spaces.
(The name is only a habit: the manifest below says which file goes with which screen.)

Languages: `darija`, `fr`, `ar`, `en`. A person sees the Darija video first; without one, the video
in their own language, then French, then Arabic, then English. When a screen has several, the panel
also offers the others ("Aussi en : …").

### The screen ids

| id | where |
|---|---|
| `dashboard` | Tableau de bord |
| `reports` | Rapports |
| `till` | Caisse : vendre |
| `till.open` | Caisse fermée : ouvrir la journée |
| `till.pay` | Caisse › Encaisser (fenêtre de paiement) |
| `till.versement` | Caisse › Versement sur le crédit |
| `till.cash` | Caisse › Entrée / sortie d’espèces, dépense |
| `till.return` | Caisse › Retour de marchandise |
| `till.close` | Caisse › Clôturer la journée |
| `tickets` | Tickets |
| `tickets.quotes` | Tickets › Devis |
| `customers` | Clients & crédit |
| `customers.pay` | Clients & crédit › Encaisser un versement |
| `customers.round` | Clients & crédit › Tournée d’encaissement (onglet « À encaisser ») |
| `purchases` | Achats › Réceptions et À payer |
| `purchases.receive` | Achats › Réceptionner (fenêtre) |
| `purchases.suppliers` | Achats › Fournisseurs |
| `purchases.cheques` | Achats › Chèques et effets |
| `purchases.deposits` | Achats › Consignes |
| `purchases.orders` | Achats › Commandes |
| `stock` | Stock › Quantités |
| `stock.products` | Stock › Produits et prix |
| `stock.product` | Stock › Fiche produit (fenêtre) |
| `stock.count` | Stock › Inventaire |
| `stock.moves` | Stock › Mouvements |
| `stock.expiry` | Stock › Péremptions |
| `stock.labels` | Stock › Étiquettes |
| `stock.pricelist` | Stock › Liste de prix |
| `stock.promos` | Stock › Promotions |
| `stock.tools` | Stock › Outils (import, export, prix en masse) |
| `cash` | Journées & chèques |
| `charges` | Charges & factures |
| `staff` | Personnel & salaires |
| `team` | Équipe & accès |
| `settings` | Réglages › Magasin |
| `settings.devices` | Réglages › Appareils |
| `settings.reports` | Réglages › Rapports |
| `settings.tills` | Réglages › Caisses et téléphones |
| `settings.loyalty` | Réglages › Fidélité |
| `settings.licence` | Réglages › Licence |
| `settings.backup` | Réglages › Sauvegarde |
| `phone` | Téléphone relié : prix et comptage |

The list lives in one file, `src/lib/help/topics.ts`; an id never changes once a video uses it.

## 3. List it in `videos/videos.json`

```json
{
  "youtubeEmbed": false,
  "videos": [
    { "id": "till.pay", "lang": "darija", "file": "till.pay.darija.mp4", "seconds": 62, "title": "خلّص الزبون" },
    { "id": "till.close", "lang": "darija", "file": "till.close.darija.mp4", "seconds": 85 },
    { "id": "till", "lang": "fr", "url": "https://youtu.be/AbCdEfGhIjK" }
  ]
}
```

Each entry:

- `id`: one of the ids above.
- `lang`: `darija`, `fr`, `ar` or `en`.
- **either** `file`: the file name in `videos/` (mp4 or webm, no folder),
  **or** `url`: an **https YouTube link** (an unlisted video is fine). Accepted forms:
  `https://youtu.be/ID`, `https://www.youtube.com/watch?v=ID`, `https://www.youtube.com/shorts/ID`,
  `https://www.youtube.com/embed/ID`, `https://www.youtube-nocookie.com/embed/ID`.
- `seconds` (optional, 1 to 900): the length shown on the panel ("Durée : 1:02"). Write it: the
  program does not download the video before the person taps play.
- `title` (optional, up to 80 characters): your own title; without it the screen's title is shown
  in the person's language.

The file is read strictly so that a mistake never breaks the program: an unknown id or language,
a file name with a folder or a space, a link that is not https YouTube, an entry with both `file` and
`url` — each such entry is left out and the others still work. For one screen and language, the
first entry counts. Unknown fields (like `"about"`) are ignored.

The program reads the list when someone first opens a help panel, and again after 10 minutes.
After changing it, the tills see the change within 10 minutes, or at once after a reload.

## 4. Files or YouTube?

**Prefer files.** They play inside the panel, on the shop's own site, and work offline once played.

The shop program's security rules (the Content-Security-Policy in `index.html` and in the `deploy/`
configurations) only let it play media from its own site and never show another site inside it
(`frame-src 'none'`). So:

- other video sites, or a file on another server, cannot be listed (such links are refused);
- a YouTube link opens **in a new page** (a big "Ouvrir la vidéo" button), and needs internet.

Playing YouTube **inside** the panel needs `"youtubeEmbed": true` in the manifest **and** the
security rules loosened for that one site, in the three `deploy/` files and in `index.html`'s meta tag
(both apply):

```
frame-src https://www.youtube-nocookie.com
```

in place of `frame-src 'none'`. The player then comes only from `youtube-nocookie.com`, starts only
when the person taps play, and is sent the site's origin as referrer (YouTube refuses to play
embedded videos without one, and the site's own `Referrer-Policy` is `no-referrer`). The
`Permissions-Policy` needs no change. This is a choice for the seller to make per installation;
the program ships with it off.

## 5. Offline

The program works without internet. The help videos follow these rules (public/sw.js):

- Videos are **never** part of the program's install: installing or updating stays light.
- A video file is **kept on the computer after it has been played once** (from its start), in a
  cache of its own that survives program updates. It then plays with no internet, and jumping
  forward or back in it works offline.
- At most 30 videos are kept, and a file over 40 MB is never kept (it plays only with internet):
  another reason to stay under 15 MB.
- The list `videos.json` is fetched fresh when there is internet; offline, the last copy is used.
- A video that was never played cannot play offline: the panel says so in one line and still shows
  the steps. A YouTube video always needs internet.

To have every till ready before a day without internet, open each important panel once and press
play.

## 6. Hide the buttons on a computer

Réglages › Appareils › **Vidéos d’aide** › "Afficher les boutons vidéo" (on by default). The choice
belongs to that computer only, like the printer. The first time a cashier opens the till on a
computer, one small line points at the button ("Touchez ▶ Vidéo…", or "Aide" with no video yet). It stays on the till screens
until the cashier taps "Compris" or opens a video, and does not come back after the program is
started again.

## 7. The demo

The public demo shows the **Aide** buttons and the panels with their steps. No
video file is shipped in this repository: `public/videos/` holds only the empty `videos.json`.

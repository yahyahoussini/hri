# HRI installed on Windows

HRI can be given to a shop as a Windows program with an installer, `HRI-Setup-<version>.exe`, besides the address opened in a browser. It is the very same shop program (`dist/`) in a window of its own: same screens, same licence codes, same backup files. What changes:

| | In the browser | Installed |
|---|---|---|
| First start | Needs internet once, at your shop address | Needs none: the whole program is in the setup file |
| Shop's data | In the browser's storage | In `%APPDATA%\HRI`, apart from any browser: clearing a browser's history cannot touch it |
| Printing | Print window, direct USB, serial port | The same, and **straight to a printer installed in Windows**, cut and drawer included, with no window |
| New version | Comes by itself from your address | You send the new setup file; the shop runs it, its data stays |
| Start with the computer, full screen | No | Two switches in Réglages › Appareils |

The code is in `desktop/`: `app/` (the window, in plain JavaScript on Electron), `installer.nsi` (the installer, NSIS), `build.mjs` (packs both) and `try.mjs` (opens the packed program and tries it).

## Make the setup file

On Windows, Linux or macOS, with Node 22 and [NSIS](https://nsis.sourceforge.io) 3:

```
npm ci
HRI_LICENCE_KEYS="<your public key>" npm run build
cd desktop
npm ci
npm run build
```

The result is `desktop/out/HRI-Setup-<version>.exe`, about 100 MB. The version is the one in the root `package.json`: raise it before each delivery.

- **Your public key** is in your back office, Sécurité › Pour le programme des magasins. Built in this way, the program trusts that key and no other.
- **Without rebuilding**: put your `hri-config.json` (same page, "Télécharger hri-config.json") in the same folder as the setup file. The installer copies it beside `HRI.exe`. It carries your key, your contact and the trial's length. Built-in keys win over it.

## Give it to a shop

1. Send the setup file (and `hri-config.json` beside it if you did not build your key in) on a USB stick or by a download link.
2. The shop opens it. No administrator password is asked: HRI goes to the person's own `%LOCALAPPDATA%\Programs\HRI`.
3. **Windows warns that the publisher is unknown**, because the file is not signed: "Informations complémentaires", then "Exécuter quand même". The warning goes away only with a code-signing certificate, bought by you in your company's name. Never tell a shop to switch its antivirus off.
4. The shop pastes your invitation link on the first screen ("J'ai un lien de mon vendeur"), or fills in its name. A click on the link itself opens the browser, not the installed program.
5. Licence: as in the browser. The shop sends its computer code, you answer with a licence code, lifetime or subscription, pasted in Réglages › Licence.

`HRI-Setup-x.exe /S` installs with no window; `/D=C:\folder`, last, chooses the folder. The exit code is 0, 3 (not a 64-bit Windows 10 or 11) or 5 (HRI is open).

**A new version**: the shop closes HRI and runs the new setup file. Its data and your `hri-config.json` stay.

**Uninstalling** keeps the shop's data in `%APPDATA%\HRI`, on purpose, and says so. Installed again, HRI finds the shop as it was.

**From the browser to the installed program**: the two do not share their data. Make a backup in the browser (Réglages › Sauvegarde), then "Remettre une sauvegarde" on the installed program's first screen. The computer code changes: a licence tied to the old one needs a new code.

## Printing through Windows

Réglages › Appareils › Imprimante de Windows lists the printers Windows knows. The one picked gets the ticket's own ESC/POS bytes through Windows' print service ("RAW"), so the printer keeps its usual driver, cuts the paper and opens the drawer. It must be an ESC/POS ticket printer. For an office printer, keep "Fenêtre d'impression".

## What the program may and may not do

- The page has its own address, `hri://app`, that never changes: the shop's data belongs to it. **Never change it**: every shop would open empty.
- The page cannot reach Node or Windows. It has four doors: what computer this is, the list of printers, a ticket to print, two switches (`app/preload.cjs`). No other site can load in the window; links open in the browser.
- The camera is allowed, the microphone and the location never.
- The `.exe` cannot be used as a plain Node program nor opened to a debugger from Node's own switches, and runs only its own packed files (Electron fuses, set in `build.mjs`).
- Errors are written to `%APPDATA%\HRI\hri.log`, with no sale, name or code in it.

## Not proven

The window, its storage and a shop created, closed and opened again are tried by `desktop/try.mjs`. A shop's own computer, its antivirus, and above all **a real ticket printer and drawer through Windows' print service** are not. Try one before you sell the installed version.

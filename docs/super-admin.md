# One back office for several programs

A seller with several programs may run one back office ("super admin") for all of them, outside this repository. This page says what that asks of HRI: **no change in the shop program**, one settings file per shop, and three steps on the seller's side.

## Why nothing changes in the program

- HRI's licence codes start with `HRI1.` and its list of stopped licences with `HRI1S.`. The shared back office signs both in that same form, with HRI's own parts, once it holds HRI's signing key. `tests/shared_admin.test.ts` reads codes and a list made by the shared back office's signing code.
- The shop talks to its seller's server at the address in `hri-config.json`. The shared server answers the same requests, under HRI's own header names.
- A code made for another program is refused here, even signed with the same key.

## The steps

1. **Take HRI's signing key over.** HRI's back office › Sécurité › "Télécharger la copie scellée de la clé" gives `hri-cle-de-signature.json`. In the shared back office, import that file with its signing passphrase. Shops that already trust this key keep working. If no shop has an HRI code yet, skip this step and give the shops the shared back office's own key.
2. **Point the shops at the shared server.** In the shared back office, Safety page, "For the program of" HRI, download `hri-config.json`. It carries the keys and, in `server`, the shared server's address:

   ```json
   { "mode": "local", "server": "https://<your shared back office's address>", "licencePublicKeys": ["…"] }
   ```

   Put it next to the shop program's `index.html` on your hosting; for the Windows version, next to the setup file ([desktop.md](desktop.md)).
3. **Stop HRI's own back office.** Do not run both: two back offices with one key would each keep half of the clients. Keep a sealed safety copy of the old one.

## Clients already in HRI's back office

There is no tool that moves them. Shops keep selling and their codes stay good; their files (contract, payments, computers) are typed again in the shared back office, and each shop asks once more to be linked. With no client yet, start directly in the shared one.

## If HRI's own server stays in use

`npm run build:server` now copies the database engine into `dist-server/node_modules`, so the folder starts on a machine with Node and nothing else (`tests/server_folder.test.ts`). Before, it stopped at once with "Cannot find package".

## Not proven

A real HRI shop, in a browser, against the shared server on the internet, from the link to a paid renewal.

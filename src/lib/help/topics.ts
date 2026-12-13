// The one list of help topics: one per screen, per tab that is a job of its own, and per important
// dialog. Each topic has a stable id (the seller names his recordings by it, see docs/videos.md),
// a short title and 3 to 6 steps in the three languages (src/lib/dict/help.ts: help.<id>.title,
// help.<id>.s1 … help.<id>.sN), and a video when the manifest public/videos/videos.json has one.
// Never rename an id: a recording made for it would stop showing.

export interface HelpTopic {
  /** Stable id: written in the manifest and in the names of the video files. */
  id: string
  /** How many steps the dictionary has for it (help.<id>.s1 to help.<id>.sN), 3 to 6. */
  steps: number
  /** Where it shows, in French, for the seller's list of recordings. */
  where: string
}

export const HELP_TOPICS = [
  { id: 'dashboard', steps: 3, where: 'Tableau de bord' },
  { id: 'reports', steps: 4, where: 'Rapports' },
  { id: 'till', steps: 5, where: 'Caisse : vendre' },
  { id: 'till.open', steps: 3, where: 'Caisse fermée : ouvrir la journée' },
  { id: 'till.pay', steps: 5, where: 'Caisse › Encaisser (fenêtre de paiement)' },
  { id: 'till.versement', steps: 4, where: 'Caisse › Versement sur le crédit' },
  { id: 'till.cash', steps: 4, where: 'Caisse › Entrée / sortie d’espèces, dépense' },
  { id: 'till.return', steps: 4, where: 'Caisse › Retour de marchandise' },
  { id: 'till.close', steps: 5, where: 'Caisse › Clôturer la journée' },
  { id: 'tickets', steps: 4, where: 'Tickets' },
  { id: 'tickets.quotes', steps: 5, where: 'Tickets › Devis' },
  { id: 'customers', steps: 5, where: 'Clients & crédit' },
  { id: 'customers.pay', steps: 4, where: 'Clients & crédit › Encaisser un versement' },
  { id: 'customers.round', steps: 4, where: 'Clients & crédit › Tournée d’encaissement' },
  { id: 'purchases', steps: 4, where: 'Achats › Réceptions et À payer' },
  { id: 'purchases.receive', steps: 5, where: 'Achats › Réceptionner (fenêtre)' },
  { id: 'purchases.suppliers', steps: 4, where: 'Achats › Fournisseurs' },
  { id: 'purchases.cheques', steps: 4, where: 'Achats › Chèques et effets' },
  { id: 'purchases.deposits', steps: 4, where: 'Achats › Consignes' },
  { id: 'purchases.orders', steps: 4, where: 'Achats › Commandes' },
  { id: 'stock', steps: 4, where: 'Stock › Quantités' },
  { id: 'stock.products', steps: 4, where: 'Stock › Produits et prix' },
  { id: 'stock.product', steps: 5, where: 'Stock › Fiche produit (fenêtre)' },
  { id: 'stock.count', steps: 5, where: 'Stock › Inventaire' },
  { id: 'stock.moves', steps: 3, where: 'Stock › Mouvements' },
  { id: 'stock.expiry', steps: 4, where: 'Stock › Péremptions' },
  { id: 'stock.labels', steps: 4, where: 'Stock › Étiquettes' },
  { id: 'stock.pricelist', steps: 4, where: 'Stock › Liste de prix' },
  { id: 'stock.promos', steps: 4, where: 'Stock › Promotions' },
  { id: 'stock.tools', steps: 4, where: 'Stock › Outils (import, export, prix en masse)' },
  { id: 'cash', steps: 4, where: 'Journées & chèques' },
  { id: 'charges', steps: 4, where: 'Charges & factures' },
  { id: 'staff', steps: 4, where: 'Personnel & salaires' },
  { id: 'team', steps: 5, where: 'Équipe & accès' },
  { id: 'settings', steps: 4, where: 'Réglages › Magasin' },
  { id: 'settings.devices', steps: 4, where: 'Réglages › Appareils' },
  { id: 'settings.reports', steps: 4, where: 'Réglages › Rapports' },
  { id: 'settings.tills', steps: 4, where: 'Réglages › Caisses et téléphones' },
  { id: 'settings.loyalty', steps: 4, where: 'Réglages › Fidélité' },
  { id: 'settings.licence', steps: 4, where: 'Réglages › Licence' },
  { id: 'settings.backup', steps: 5, where: 'Réglages › Sauvegarde' },
  { id: 'phone', steps: 4, where: 'Téléphone relié : prix et comptage' },
] as const satisfies readonly HelpTopic[]

export type HelpId = (typeof HELP_TOPICS)[number]['id']

export const HELP_IDS: readonly HelpId[] = HELP_TOPICS.map((h) => h.id)

const BY_ID = new Map<string, HelpTopic>(HELP_TOPICS.map((h) => [h.id, h]))

export const isHelpId = (v: unknown): v is HelpId => typeof v === 'string' && BY_ID.has(v)

export const helpTopic = (id: HelpId): HelpTopic => BY_ID.get(id)!

/** The dictionary keys of a topic: its title, then its steps in order. */
export const helpKeys = (id: HelpId): { title: string; steps: string[] } => ({
  title: `help.${id}.title`,
  steps: Array.from({ length: helpTopic(id).steps }, (_, i) => `help.${id}.s${i + 1}`),
})

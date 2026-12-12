// Fixed lists of codes for the link with the seller's server (src/lib/local/serverLink.ts, db/local_130_server.sql).
export const families: Record<string, string[]> = {
  'link.state_': ['linked', 'waiting', 'refused', 'no_ref', 'new'],
  // Refusals raised by the link itself.
  'err.': ['link_not_ready', 'link_unreachable', 'link_pay_refused'],
}

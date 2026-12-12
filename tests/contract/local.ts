// Fixed lists of codes for the program installed on the shop's computer: first start, sign-in, licence, backups.
export const families: Record<string, string[]> = {
  'local.auto_folder_': ['saved', 'none', 'permission', 'failed'],
  'local.auto_server_': ['sent', 'failed', 'needs_passphrase'],
  'local.backup_': ['not_a_backup', 'needs_passphrase', 'wrong_passphrase', 'damaged'],
  'local.backup_kind_': ['manual', 'auto', 'restored'],
  'local.bar_': ['trial_ended', 'ended', 'suspended'],
  'local.code_': ['format', 'signature', 'version', 'device', 'older', 'expired', 'in_use'],
  'local.hold_': ['clock', 'device'],
  'local.kind_': ['trial', 'lifetime', 'monthly', 'yearly'],
  'local.safety_': ['upgrade', 'restore'],
  'local.state_': ['trial', 'trial_ended', 'ok', 'grace', 'ended', 'suspended'],
  // Audit actions written by db/local_110_keys.sql.
  'audit.': ['licence.corrected', 'licence.unverified', 'setup.invite_kept'],
  // Refusals raised by the installed program (db/local_*.sql and src/lib/local/shop.ts).
  'err.': ['shop_exists', 'name_taken', 'clock_back', 'wrong_device', 'code_not_new', 'no_shop', 'other_shop', 'backup_unusable', 'backup_newer'],
}

// Fixed lists of codes for product entry, counting, labels and imports.
export const families: Record<string, string[]> = {
  // Why stock was corrected: a counting mistake, or a loss (the database keeps breakage, expiry and theft).
  'reason.': ['count', 'breakage', 'expiry', 'theft'],
  // What is wrong with a row of an imported spreadsheet (import_products).
  'import.err_': ['bad_barcode', 'dup_in_file', 'name_required', 'name_too_long', 'bad_price', 'price_levels_order', 'bad_cost', 'bad_stock', 'bad_min', 'bad_unit', 'pack_barcode', 'bad_step', 'price_steps_order'],
  // The columns of a catalogue file, read and written.
  'tools.col_': ['barcode', 'name', 'name_ar', 'family', 'unit', 'price_detail', 'price_demi_gros', 'price_gros', 'cost_price', 'stock', 'min_stock', 'demi_gros_from', 'gros_from'],
  // The sheets of labels.
  'labels.size_': ['small', 'medium', 'shelf'],
}

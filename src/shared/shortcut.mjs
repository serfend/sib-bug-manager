// The renderer records a canonical chord. Never pass arbitrary accelerator strings
// from the workspace to the operating system.
/** @param {string} chord */
export function validShortcut(chord) {
  if (typeof chord !== 'string' || !/^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|Space|F[1-9]|F1[0-9]|F2[0-4]|PrintScreen)$/.test(chord)) return false
  if (/(^|\+)F(5|11|12)$/.test(chord) || /^(Alt\+F4|Ctrl\+[ACFLNPRSTVWXYZ]|Ctrl\+Shift\+[CIJNRTVWZ]|Alt\+Space)$/.test(chord)) return false
  return /^(Ctrl|Alt)\+/.test(chord) || /^(Shift\+)?(F\d+|PrintScreen)$/.test(chord)
}

/** @param {string} chord */
export function globalCaptureKey(chord) {
  return validShortcut(chord) && /^(Ctrl\+(Alt|Shift)\+|F\d+$|PrintScreen$)/.test(chord)
}

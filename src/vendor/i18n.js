// Stands in for Rigby2D's editor translation function: fills {placeholders} in the English messages.
export const t = (text, params = {}) => text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));

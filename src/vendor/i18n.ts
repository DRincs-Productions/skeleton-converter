// Stands in for Rigby2D's editor translation function: fills {placeholders} in the English messages.
export const t = (text: string, params: Record<string, unknown> = {}) => text.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in params ? String(params[k]) : m));

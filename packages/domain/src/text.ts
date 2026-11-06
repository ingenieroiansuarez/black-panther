/** Folds text for matching: "ROSÉ", "rosé" and "rose" are the same word to someone searching. */
export const foldText = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase();

/** True when every word of the query appears in the text, ignoring case and accents. */
export function matchesSearch(text: string, query: string): boolean {
  const haystack = foldText(text);
  return foldText(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

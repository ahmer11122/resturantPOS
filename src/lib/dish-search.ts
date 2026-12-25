/**
 * Bidirectional Roman-Urdu ↔ English food synonym matching for instant dish search.
 * Typing "chai" matches "Tea" and "Doodh Patti Chai"; typing "murghi" matches "Chicken Karahi".
 */

export const FOOD_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["chai", "tea", "doodh patti", "patti", "kahwa", "qahwa", "green tea"],
  ["roti", "naan", "chapati", "chapatti", "paratha", "kulcha", "bread", "breads"],
  ["murghi", "murgh", "chicken", "chiken"],
  ["gosht", "mutton", "beef", "lamb", "bakra", "meat"],
  ["chawal", "rice", "biryani", "pulao", "pilaf"],
  ["botal", "cold drink", "drink", "drinks", "soda", "pepsi", "coke", "sprite", "7up", "fanta", "cola"],
  ["pani", "paani", "water", "mineral"],
  ["meetha", "sweet", "dessert", "desserts", "kheer", "gulab jamun", "halwa", "ice cream"],
  ["daal", "dal", "lentil", "lentils"],
  ["kabab", "kebab", "seekh", "tikka", "boti", "bbq", "barbecue"],
  ["lassi", "shake", "sharbat", "juice", "margarita"],
  ["anda", "egg", "omelette"],
  ["aloo", "alu", "potato", "fries", "chips"],
  ["sabzi", "veg", "vegetable", "palak", "paneer"],
  ["machli", "fish"],
  ["jhinga", "prawn", "shrimp"],
  ["salan", "curry", "curries", "karahi", "handi", "nihari", "korma", "qorma"],
  ["raita", "chutney", "salad", "kachumber"],
  ["nashta", "breakfast", "halwa puri"],
] as const;

function normalize(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Expands a single search token into all synonym variants from matching groups. */
export function expandSearchTerms(term: string): string[] {
  const token = normalize(term);
  if (!token) return [];
  const expanded = new Set<string>([token]);

  for (const group of FOOD_SYNONYM_GROUPS) {
    const matched = group.some((entry) => {
      if (entry === token) return true;
      if (token.length >= 3) {
        if (entry.startsWith(token)) return true;
        // Also match word prefixes inside multi-word group entries (e.g. "patti" in "doodh patti")
        return entry.split(" ").some((part) => part.length >= 3 && part.startsWith(token));
      }
      return false;
    });
    if (matched) {
      for (const entry of group) expanded.add(entry);
    }
  }

  return [...expanded];
}

export interface SearchableDish {
  name: string;
  description?: string;
  category?: string;
  aliases?: string;
}

/**
 * Returns true if every whitespace-separated token in `rawQuery` matches the dish directly
 * or via any bidirectional Roman-Urdu / English synonym group.
 */
export function matchesDishQuery(item: SearchableDish, rawQuery: string): boolean {
  const q = normalize(rawQuery);
  if (!q) return true;
  const haystack = normalize(
    `${item.name} ${item.description ?? ""} ${item.category ?? ""} ${item.aliases ?? ""}`,
  );
  if (!haystack) return false;

  const tokens = q.split(" ").filter(Boolean);
  return tokens.every((token) => {
    if (haystack.includes(token)) return true;
    const synonyms = expandSearchTerms(token);
    return synonyms.some((syn) => haystack.includes(syn));
  });
}

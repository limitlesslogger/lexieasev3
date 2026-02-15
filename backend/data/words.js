// Curated base words for dyslexia practice
// These are loaded from Free Dictionary API when available
// Falls back to local data if API unavailable

export const BASE_WORDS = [
  // 1-syllable (easy)
  "cat",
  "pan",
  "book",
  "dog",
  "bat",
  "hat",
  "pen",
  "bed",
  "red",
  "sit",
  "run",
  "jump",
  "play",
  "stand",
  "walk",
  "dance",
  "sing",
  "talk",
  "read",
  "eat",
  "man",
  "boy",
  "girl",
  "woman",
  "me",
  "you",
  "he",
  "she",
  "we",
  "they",

  // 2-syllables (medium)
  "apple",
  "water",
  "happy",
  "yellow",
  "green",
  "orange",
  "purple",
  "table",
  "window",
  "mother",
  "father",
  "brother",
  "sister",
  "teacher",
  "student",
  "morning",
  "evening",
  "butterfly",
  "elephant",
  "rabbit",
  "monkey",
  "picture",
  "number",
  "letter",

  // 3+ syllables (hard)
  "beautiful",
  "animal",
  "computer",
  "bicycle",
  "education",
  "important",
  "different",
  "telephone",
  "dinosaur",
  "library",
  "person",
  "family",
  "together",
  "remember",
  "understand",
  "children",
  "afternoon",
  "restaurant",
  "intelligence",
  "adventure",
];

// Helper: extract syllables
function getSyllables(word) {
  const match = word.match(/[^aeiouy]*[aeiouy]+/g) || [word];
  return match.map((s) => s.toLowerCase());
}

// Generate static word list (will be replaced by dynamic API call in controller)
export const WORDS = BASE_WORDS.map((word, idx) => ({
  id: `w${idx + 1}`,
  text: word,
  syllables: getSyllables(word),
}));

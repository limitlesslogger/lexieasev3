import axios from "axios";
import fs from "fs";
import path from "path";

const DICT_API = "https://api.dictionaryapi.dev/api/v2/entries/en/";
const CACHE_FILE = path.join(process.cwd(), "data", "word_cache.json");

// Base dyslexia-friendly words (curated for difficulty levels)
const BASE_WORDS = [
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
  "sit",
  "stand",
  "walk",
  "dance",
  "sing",
  "talk",
  "read",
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

let wordCache = {};

// Load cache from disk
function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = fs.readFileSync(CACHE_FILE, "utf-8");
      wordCache = JSON.parse(data);
      console.log(`✓ Loaded ${Object.keys(wordCache).length} words from cache`);
    }
  } catch (err) {
    console.warn("Could not load word cache:", err.message);
    wordCache = {};
  }
}

// Save cache to disk
function saveCache() {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(wordCache, null, 2));
  } catch (err) {
    console.warn("Could not save word cache:", err.message);
  }
}

// Fetch word from Free Dictionary API
async function fetchWordFromDict(word) {
  try {
    const resp = await axios.get(`${DICT_API}${word}`, { timeout: 5000 });
    const entry = resp.data[0];

    if (!entry) return null;

    // Extract syllables from phonetic (e.g., "ˈæpəl" → ["ap", "ple"])
    const syllables = extractSyllables(word);

    // Extract example sentences
    const examples = extractExamples(entry);

    return {
      word,
      syllables,
      phonetic: entry.phonetic || "",
      meanings: entry.meanings || [],
      examples,
      partOfSpeech: entry.meanings?.[0]?.partOfSpeech || "noun",
    };
  } catch (err) {
    console.warn(`Could not fetch "${word}" from dictionary:`, err.message);
    return null;
  }
}

// Simple syllable extraction (regex-based)
function extractSyllables(word) {
  const match = word.match(/[^aeiouy]*[aeiouy]+/g) || [word];
  return match.map((s) => s.toLowerCase());
}

// Extract example sentences from dictionary entry
function extractExamples(entry) {
  const examples = [];

  if (entry.meanings) {
    for (const meaning of entry.meanings) {
      if (meaning.definitions) {
        for (const def of meaning.definitions) {
          if (def.example) {
            examples.push(def.example.replace(/["`]/g, "").trim());
            if (examples.length >= 2) break;
          }
        }
      }
      if (examples.length >= 2) break;
    }
  }

  return examples;
}

// Get word (from cache or fetch)
export async function getWord(word) {
  if (wordCache[word]) {
    return wordCache[word];
  }

  const data = await fetchWordFromDict(word);
  if (data) {
    wordCache[word] = data;
    saveCache();
    return data;
  }

  // Fallback: return minimal data
  return {
    word,
    syllables: extractSyllables(word),
    phonetic: "",
    examples: [],
  };
}

// Get multiple words
export async function getWords(words) {
  const results = [];
  for (const w of words) {
    const data = await getWord(w);
    results.push(data);
  }
  return results;
}

// Generate dynamic word list
export async function generateWordList() {
  loadCache();

  // Return base words, enriched with dictionary data if available
  const words = [];
  for (let i = 0; i < BASE_WORDS.length; i++) {
    const word = BASE_WORDS[i];
    const cached = wordCache[word];

    words.push({
      id: `w${i + 1}`,
      text: word,
      syllables: cached?.syllables || extractSyllables(word),
      phonetic: cached?.phonetic || "",
    });
  }

  return words;
}

// Generate sentences from words (template-based)
export function generateSentencesFromWords(words) {
  const templates = [
    (w) => `I like the ${w}`,
    (w) => `The ${w} is beautiful`,
    (w) => `I see a ${w}`,
    (w) => `Can you see the ${w}?`,
    (w) => `The ${w} is here`,
    (w) => `I have a ${w}`,
    (w) => `Look at the ${w}`,
    (w) => `The ${w} looks nice`,
    (w) => `I found a ${w}`,
    (w) => `Where is the ${w}?`,
  ];

  const sentences = [];
  let id = 1;

  for (const word of words) {
    for (const template of templates) {
      sentences.push({
        id: `s${id++}`,
        text: template(word),
        baseWord: word,
      });
    }
  }

  return sentences;
}

// Initialize cache on startup
loadCache();

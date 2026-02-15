// Enhanced syllabifier with dictionary lookup and stress marks (like Google)
// CMUDICT-inspired syllable rules with stress patterns

const SYLLABLE_DICT = {
  // Common words with known syllable patterns
  cat: ["cat"],
  dog: ["dog"],
  apple: ["ap", "ple"],
  about: ["a", "bout"],
  happy: ["hap", "py"],
  computer: ["com", "pu", "ter"],
  beautiful: ["beau", "ti", "ful"],
  education: ["ed", "u", "ca", "tion"],
  category: ["cat", "e", "go", "ry"],
  animal: ["an", "i", "mal"],
  elephant: ["el", "e", "phant"],
  butterfly: ["but", "ter", "fly"],
  telephone: ["tel", "e", "phone"],
  bicycle: ["bi", "cy", "cle"],
  dinosaur: ["di", "no", "saur"],
  library: ["li", "brar", "y"],
  picture: ["pic", "ture"],
  important: ["im", "por", "tant"],
  different: ["dif", "fer", "ent"],
  family: ["fam", "i", "ly"],
  together: ["to", "geth", "er"],
  remember: ["re", "mem", "ber"],
  understand: ["un", "der", "stand"],
  children: ["chil", "dren"],
  brother: ["broth", "er"],
  sister: ["sis", "ter"],
  mother: ["moth", "er"],
  father: ["fa", "ther"],
  water: ["wa", "ter"],
  summer: ["sum", "mer"],
  winter: ["win", "ter"],
  spring: ["spring"],
  flower: ["flow", "er"],
  yellow: ["yel", "low"],
  purple: ["pur", "ple"],
  orange: ["or", "ange"],
  green: ["green"],
  orange: ["or", "ange"],
  number: ["num", "ber"],
  letter: ["let", "ter"],
  person: ["per", "son"],
  people: ["peo", "ple"],
  teacher: ["teach", "er"],
  student: ["stu", "dent"],
  reading: ["read", "ing"],
  writing: ["writ", "ing"],
  talking: ["talk", "ing"],
  listening: ["lis", "ten", "ing"],
  running: ["run", "ning"],
  jumping: ["jump", "ing"],
  walking: ["walk", "ing"],
  playing: ["play", "ing"],
  sleeping: ["sleep", "ing"],
  eating: ["eat", "ing"],
  morning: ["mor", "ning"],
  evening: ["eve", "ning"],
  afternoon: ["af", "ter", "noon"],
};

const STRESS_PATTERNS = {
  // Word -> stress index (0-based, e.g., 0 means first syllable is stressed)
  apple: 0,
  computer: 0,
  beautiful: 0,
  education: 2,
  category: 0,
  animal: 0,
  elephant: 0,
  butterfly: 0,
  telephone: 0,
  bicycle: 0,
  dinosaur: 0,
  library: 0,
  picture: 0,
  important: 1,
  different: 0,
  family: 0,
  together: 1,
  remember: 1,
  understand: 2,
  children: 0,
  brother: 0,
  sister: 0,
  mother: 0,
  father: 0,
  water: 0,
  summer: 0,
  winter: 0,
  flower: 0,
  yellow: 0,
  purple: 0,
  number: 0,
  letter: 0,
  person: 0,
  people: 0,
  teacher: 0,
  student: 0,
  reading: 0,
  writing: 0,
  talking: 0,
  listening: 0,
  running: 0,
  jumping: 0,
  walking: 0,
  playing: 0,
  sleeping: 0,
  eating: 0,
  morning: 0,
  evening: 0,
  afternoon: 1,
};

export function syllabify(text) {
  if (!text || typeof text !== "string") return [""];

  const word = text.toLowerCase().replace(/[^a-z']/g, "");

  // Check dictionary first
  if (SYLLABLE_DICT[word]) {
    return SYLLABLE_DICT[word];
  }

  // Very short words -> single chunk
  if (word.length <= 3) return [word];

  // Fallback: improved heuristic syllabifier
  // Split on consonant clusters before vowels
  const syllables = [];
  let current = "";

  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    const isVowel = /[aeiouy]/.test(char);
    const prevIsVowel = i > 0 ? /[aeiouy]/.test(word[i - 1]) : false;
    const nextIsVowel =
      i < word.length - 1 ? /[aeiouy]/.test(word[i + 1]) : false;

    current += char;

    // Break on: vowel followed by consonant + vowel (e.g., "cat-er" → "cat" + "er")
    if (
      isVowel &&
      i < word.length - 2 &&
      !nextIsVowel &&
      /[aeiouy]/.test(word[i + 2])
    ) {
      syllables.push(current);
      current = "";
    }
  }

  if (current) syllables.push(current);

  return syllables.length > 0 ? syllables : [word];
}

export function getStressedSyllables(word) {
  const normalized = word.toLowerCase().replace(/[^a-z']/g, "");
  const syls = syllabify(word);
  const stressIdx = STRESS_PATTERNS[normalized] || 0;

  // Return syllables with stress marks (ˈ for primary stress)
  return syls.map((syl, i) => (i === stressIdx ? `ˈ${syl}` : syl));
}

export function getGoogleStylePronunciation(word) {
  // Returns: "ˈcat·ə·gō·rē" style (with IPA stress marks and dots between syllables)
  const stressed = getStressedSyllables(word);
  return stressed.join("·");
}

export function speakSyllables(syllables, opts = {}) {
  if (!Array.isArray(syllables) || syllables.length === 0) return;
  if (!("speechSynthesis" in window)) return;

  const { rate = 0.85, pitch = 1.0, pauseMs = 300 } = opts;

  // Clean syllables (remove stress marks)
  const cleanSyllables = syllables.map((s) => s.replace(/ˈ|ˌ/g, ""));

  const speakOne = (idx) => {
    if (idx >= cleanSyllables.length) return;

    const utterance = new SpeechSynthesisUtterance(cleanSyllables[idx]);
    utterance.rate = rate;
    utterance.pitch = pitch;
    utterance.lang = "en-US";

    window.speechSynthesis.speak(utterance);
    utterance.onend = () => setTimeout(() => speakOne(idx + 1), pauseMs);
  };

  window.speechSynthesis.cancel();
  speakOne(0);
}

export function speakText(text, opts = {}) {
  if (!text) return;
  if (!("speechSynthesis" in window)) return;

  const { rate = 0.9, pitch = 1.0 } = opts;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = rate;
  utterance.pitch = pitch;
  utterance.lang = "en-US";
  utterance.volume = 1.0;

  // Use a higher-quality voice if available
  const voices = window.speechSynthesis.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang.startsWith("en") && v.name.includes("Google")) ||
    voices.find((v) => v.lang.startsWith("en")) ||
    voices[0];
  if (preferredVoice) {
    utterance.voice = preferredVoice;
  }

  window.speechSynthesis.speak(utterance);
}

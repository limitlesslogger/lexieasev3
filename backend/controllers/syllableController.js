let nlp = null;

// Try to load compromise NLP (optional)
try {
  const nlpDefault = (await import("compromise")).default;
  nlp = nlpDefault;
  try {
    const plg = (await import("compromise-syllables")).default;
    if (plg && nlp) nlp.extend(plg);
  } catch (e) {
    // plugin not available — continue with base nlp
  }
} catch (e) {
  // compromise not installed — fallback to heuristic only
  console.warn("compromise NLP not installed; using fallback syllabifier");
  nlp = null;
}

// Simple fallback syllabifier (same heuristic as frontend)
function fallbackSyllables(word) {
  if (!word || typeof word !== "string") return [""];
  const w = word.toLowerCase().replace(/[^a-z']/g, "");
  if (w.length <= 3) return [w];
  const re =
    /[^aeiouy]*[aeiouy]+(?:[^aeiouy](?=[^aeiouy]*[aeiouy])|[^aeiouy]*)/g;
  const parts = w.match(re);
  return parts || [w];
}

export const syllabify = async (req, res) => {
  try {
    const { word, speak } = req.body || {};
    if (!word || typeof word !== "string") {
      return res.status(400).json({ error: "Missing `word` in body" });
    }

    let syllables = null;

    // Try NLP if available
    if (nlp) {
      try {
        const doc = nlp(word);
        // many compromise plugins add `syllables()` or `syllable()` helpers
        if (typeof doc.syllables === "function") {
          const s = doc.syllables();
          // Normalize: if plugin returns array-of-arrays, join inner arrays
          if (Array.isArray(s)) {
            syllables = s.map((item) =>
              Array.isArray(item) ? item.join("") : String(item),
            );
          } else if (s && typeof s.toArray === "function") {
            syllables = s.toArray().map(String);
          } else {
            syllables = [String(s)];
          }
        }
      } catch (e) {
        // plugin call failed — ignore and fallback
        syllables = null;
      }
    }

    if (!syllables) syllables = fallbackSyllables(word);

    // Optionally speak on the server (macOS server uses `say` package)
    if (speak) {
      try {
        // eslint-disable-next-line global-require
        const say = require("say");
        // speak syllables sequentially
        const speakOne = (idx) => {
          if (idx >= syllables.length) {
            // finally speak whole word
            return say.speak(word);
          }
          say.speak(syllables[idx], undefined, 1.0, (err) => {
            if (err) console.error("say error", err);
            setTimeout(() => speakOne(idx + 1), 300);
          });
        };
        speakOne(0);
      } catch (e) {
        // speaking not available — ignore
        console.warn("Server TTS not available:", e.message || e);
      }
    }

    return res.json({ syllables, syllableSplit: syllables.join(" - ") });
  } catch (err) {
    console.error("syllabify error", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

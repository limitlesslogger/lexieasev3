import axios from "axios";
import FormData from "form-data";
import dotenv from "dotenv";
import WordState from "../models/WordState.js";
import LetterState from "../models/LetterState.js";
import { selectNextState } from "../src/bandit/selectNext.js";
import { updateBanditState } from "../src/bandit/updateState.js";
import { WORDS } from "../data/words.js";

dotenv.config();
const ML_SERVICE_URL =
  process.env.ML_SERVICE_URL || "http://localhost:5555/transcribe";

// Helper: extract syllables from a word (simple heuristic)
function getSyllables(word) {
  const text = word.toLowerCase();
  // Simple syllable split: by vowel groups
  const match = text.match(/[^aeiouy]*[aeiouy]+/g) || [text];
  return match;
}

// Chooses the next word based on the student's weakest letters & syllables
export const getNextWord = async (req, res) => {
  try {
    const studentId = req.user._id;

    // Get weakest letters (primary signal)
    const weakLetterStates = await LetterState.find({ studentId })
      .sort({ avgReward: 1 }) // lowest = hardest
      .limit(3);

    let weakLetters = weakLetterStates.map((ls) => ls.letter);

    // Fallback for new users
    if (weakLetters.length === 0) {
      weakLetters = ["a", "e", "i"];
    }

    // Score words: prioritize words with weak letters AND hard syllables
    const scoreWord = (wordText, letters) => {
      const text = wordText.toLowerCase();
      let score = 0;

      // Count weak letters
      for (const letter of letters) {
        score += text.split(letter).length - 1;
      }

      // Bonus for multi-syllable words (more practice)
      const syllables = getSyllables(text);
      score += Math.max(0, syllables.length - 1) * 0.5;

      return score;
    };

    const rankedWords = WORDS.map((w) => ({
      ...w,
      score: scoreWord(w.text, weakLetters),
    })).filter((w) => w.score > 0);

    // Fallback: if no word stresses weak letters
    const finalWords =
      rankedWords.length > 0
        ? rankedWords
        : WORDS.map((w) => ({ ...w, score: 1 }));

    // Ensure WordState exists for all final words
    await Promise.all(
      finalWords.map((word) =>
        WordState.findOneAndUpdate(
          { studentId, wordId: word.id },
          {},
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ),
      ),
    );

    // Fetch candidate states
    const candidateStates = await WordState.find({
      studentId,
      wordId: { $in: finalWords.map((w) => w.id) },
    });

    if (candidateStates.length === 0) {
      return res.status(500).json({
        success: false,
        error: "No word states available",
      });
    }

    const RECENT_WINDOW_MS = 30 * 1000; // 30 seconds - avoid recent repeats

    const now = Date.now();

    const filteredStates = candidateStates.filter((state) => {
      if (!state.lastShownAt) return true;
      return now - new Date(state.lastShownAt).getTime() > RECENT_WINDOW_MS;
    });

    // Fallback if all filtered out
    const selectionPool =
      filteredStates.length > 0 ? filteredStates : candidateStates;

    // ✓ Bandit selection: exploits hard words, explores easy ones
    const chosenState = selectNextState(selectionPool);

    // Deactivate other words
    await WordState.updateMany(
      {
        studentId,
        isActive: true,
        wordId: { $ne: chosenState.wordId },
      },
      { isActive: false },
    );

    // Activate chosen word
    chosenState.isActive = true;
    chosenState.lastShownAt = new Date();
    await chosenState.save();

    // Return word with syllables for UI
    const chosenWord = WORDS.find((w) => w.id === chosenState.wordId);
    const syllables = getSyllables(chosenWord.text);

    return res.json({
      success: true,
      wordId: chosenWord.id,
      word: chosenWord.text,
      syllables: syllables,
      targetLetters: weakLetters,
    });
  } catch (err) {
    console.error("getNextWord error:", err);
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
};

export const geminiWordAttempt = async (req, res) => {
  try {
    const studentId = req.user._id;
    const { wordId, expected, responseTimeMs } = req.body;
    const audio = req.file;

    if (!wordId || !expected || !audio || responseTimeMs === undefined) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields for word attempt",
      });
    }

    const wordState = await WordState.findOne({ studentId, wordId });

    if (!wordState) {
      return res.status(409).json({
        success: false,
        message: "No active word or word mismatch",
      });
    }

    const form = new FormData();
    form.append("audio", audio.buffer, {
      filename: "speech.webm",
      contentType: audio.mimetype || "audio/webm",
    });

    let spoken = "";
    let confidence = 0;
    try {
      const resp = await axios.post(ML_SERVICE_URL, form, {
        headers: {
          ...form.getHeaders(),
        },
        timeout: 120000,
      });
      spoken = (resp.data?.transcript || "").toLowerCase().trim();
      confidence = resp.data?.confidence || 0;
      console.log(
        `✓ ASR transcribed (confidence: ${(confidence * 100).toFixed(1)}%) "${expected}" as "${spoken}"`,
      );
    } catch (err) {
      console.error("❌ Local ASR request failed:", err?.message || err);
      return res
        .status(502)
        .json({ success: false, message: "Local ASR service error" });
    }

    const normalize = (text) =>
      text
        .toLowerCase()
        .replace(/[^a-z\s]/g, "")
        .replace(/\s+/g, " ")
        .trim();

    const expectedNorm = normalize(expected);
    const spokenNorm = normalize(spoken);

    const wordCorrect = expectedNorm === spokenNorm;

    console.log("HIT /words/attempt-audio", {
      wordId,
      expected,
      spoken,
      responseTimeMs,
    });

    console.log("ATTEMPT UPDATE", {
      wordId,
      expected,
      studentId,
    });

    const problemLetters = new Set();
    const minLen = Math.min(expectedNorm.length, spokenNorm.length);

    for (let i = 0; i < minLen; i++) {
      const expChar = expectedNorm[i];
      const spkChar = spokenNorm[i];

      if (expChar !== spkChar) {
        if (expChar >= "a" && expChar <= "z") {
          problemLetters.add(expChar);
        }
      }
    }

    const fluencyScore = Math.min(1, 3000 / Number(responseTimeMs));

    const wordReward = 0.6 * (wordCorrect ? 1 : 0) + 0.4 * fluencyScore;

    console.log("REWARD DEBUG", {
      responseTimeMs,
      fluencyScore,
      wordCorrect,
      wordReward,
    });

    await updateBanditState(wordState, wordReward);
    wordState.isActive = false;
    await wordState.save();

    for (const letter of problemLetters) {
      const letterState = await LetterState.findOne({ studentId, letter });
      if (!letterState) continue;
      const letterPenalty = 0.2;
      updateBanditState(letterState, -letterPenalty);
      await letterState.save();
    }

    return res.json({
      success: true,
      wordCorrect,
      problemLetters: Array.from(problemLetters),
      transcript: spoken,
      message: wordCorrect
        ? "Good job! Keep going."
        : "Nice try! Focus on the highlighted sounds.",
    });
  } catch (err) {
    console.error("Word attempt error:", err);
    return res
      .status(500)
      .json({ success: false, message: "Word evaluation failed" });
  }
};

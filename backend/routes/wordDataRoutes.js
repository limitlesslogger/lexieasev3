import express from "express";
import {
  getWord,
  generateWordList,
  generateSentencesFromWords,
} from "../services/wordService.js";

const router = express.Router();

// GET /api/words/list - Get enriched word list with dictionary data
router.get("/list", async (req, res) => {
  try {
    const words = await generateWordList();
    return res.json({
      success: true,
      total: words.length,
      words,
    });
  } catch (err) {
    console.error("Error generating word list:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/words/:word - Get word details from dictionary
router.get("/:word", async (req, res) => {
  try {
    const { word } = req.params;
    const data = await getWord(word.toLowerCase());
    return res.json({
      success: true,
      data,
    });
  } catch (err) {
    console.error("Error fetching word:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/words/sentences/generated - Get auto-generated sentences from words
router.get("/sentences/generated", async (req, res) => {
  try {
    const words = await generateWordList();
    const baseWords = words.map((w) => w.text);
    const sentences = generateSentencesFromWords(baseWords);
    return res.json({
      success: true,
      total: sentences.length,
      sentences: sentences.slice(0, 50), // Limit to first 50
    });
  } catch (err) {
    console.error("Error generating sentences:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

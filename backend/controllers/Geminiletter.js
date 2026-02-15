import fs from "fs";
import dotenv from "dotenv";
import axios from "axios";
import FormData from "form-data";

import LetterState from "../models/LetterState.js";
import { selectNextState } from "../src/bandit/selectNext.js";
import { updateBanditState } from "../src/bandit/updateState.js";

dotenv.config();

const ML_SERVICE_URL =
  process.env.ML_SERVICE_URL || "http://localhost:5555/transcribe";

const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");
const EPSILON = 0.3;

export const getNextLetter = async (req, res) => {
  const studentId = req.user._id;

  // Deactivate any previous active letter
  await LetterState.updateMany(
    { studentId, isActive: true },
    { isActive: false },
  );

  // Cold start: ensure all letters exist
  await Promise.all(
    LETTERS.map((letter) =>
      LetterState.findOneAndUpdate(
        { studentId, letter },
        {},
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        },
      ),
    ),
  );

  const states = await LetterState.find({ studentId });

  const chosen = selectNextState(states, EPSILON);

  chosen.isActive = true;
  await chosen.save();

  res.json({ letter: chosen.letter });
};

export const geminiLetterAttempt = async (req, res) => {
  try {
    const studentId = req.user._id;
    const { letter } = req.body;
    const audio = req.file;

    if (!letter || !audio) {
      return res.status(400).json({
        success: false,
        message: "Missing letter or audio",
      });
    }

    // 🔒 Enforce active letter
    const state = await LetterState.findOne({
      studentId,
      letter,
      isActive: true,
    });

    if (!state) {
      return res.status(409).json({
        success: false,
        message: "No active letter to attempt",
      });
    }

    /* =====================
       Local ASR Transcription (ml_service)
    ====================== */

    // send audio.buffer to local ml_service via multipart/form-data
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
        `✓ Letter ASR (confidence: ${(confidence * 100).toFixed(1)}%) heard: "${spoken}"`,
      );
    } catch (err) {
      console.error("❌ Local ASR request failed:", err?.message || err);
      return res
        .status(502)
        .json({ success: false, message: "Local ASR service error" });
    }

    /* =====================
       Scoring (Gemini → reward)
    ====================== */

    const LETTER_MAP = {
      a: ["a", "eh", "ay"],
      b: ["b", "bee", "be"],
      c: ["c", "see", "sea"],
      d: ["d", "dee"],
      e: ["e", "ee"],
      f: ["f", "ef"],
      g: ["g", "gee", "jee"],
      h: ["h", "aitch"],
      i: ["i", "eye"],
      j: ["j", "jay"],
      k: ["k", "kay"],
      l: ["l", "el"],
      m: ["m", "em"],
      n: ["n", "en"],
      o: ["o", "oh"],
      p: ["p", "pee"],
      q: ["q", "cue"],
      r: ["r", "are", "ar"],
      s: ["s", "ess"],
      t: ["t", "tee"],
      u: ["u", "you"],
      v: ["v", "vee"],
      w: ["w", "double u", "double you"],
      x: ["x", "ex"],
      y: ["y", "why"],
      z: ["z", "zee", "zed"],
    };

    const variants = LETTER_MAP[letter] || [];

    let score = 0;
    let matched = false;

    for (const v of variants) {
      if (spoken === v || spoken.includes(v)) {
        score = 100;
        matched = true;
        break;
      }
    }

    if (!matched && spoken.length > 0) score = 30;

    // 🎯 Normalize Gemini output → bandit reward
    const reward = score >= 80 ? 1 : score >= 30 ? 0.4 : 0;

    /* =====================
       Bandit Update
    ====================== */

    await updateBanditState(state, reward);
    state.isActive = false;
    await state.save();

    res.json({
      success: true,
      letter,
      transcript: spoken,
      score,
      reward,
      avgReward: state.avgReward,
      message: reward >= 1 ? "🎉 Correct!" : "❌ Try again",
    });
  } catch (err) {
    console.error("Letter attempt error:", err);

    res.status(500).json({
      success: false,
      message: "Letter evaluation failed",
    });
  }
};

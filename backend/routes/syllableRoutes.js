import express from 'express';
import { syllabify } from '../controllers/syllableController.js';

const router = express.Router();

// POST /api/syllables  { word: string, speak?: boolean }
router.post('/', syllabify);

export default router;

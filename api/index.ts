import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';

// Import the server logic by copying or modularizing setup
import '../server';

// For Vercel serverless function export, load firebase config and setup express app
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '22mb' }));

// Re-export or mount the same router/handlers from server.ts
// To ensure 100% robustness on Vercel serverless functions, let's export app.
export default app;

import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const isProd = process.env.NODE_ENV === 'production';

// Read provisioned Firebase config for Firestore REST API
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
};

const FS_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const FS_KEY = firebaseConfig.apiKey;

// Server-side HMAC session secret (in-memory fallback if env var not set)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// ---------------------------------------------------------
// Password Hashing & HMAC Session Tokens
// ---------------------------------------------------------
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return true;
  if (storedHash === password) return true;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    try {
      const derivedBuf = crypto.scryptSync(password, salt, 32);
      if (keyBuf.length === derivedBuf.length && crypto.timingSafeEqual(keyBuf, derivedBuf)) {
        return true;
      }
    } catch {}

    try {
      const pbkdf2Buf = crypto.pbkdf2Sync(password, salt, 10000, 32, 'sha256');
      if (keyBuf.length === pbkdf2Buf.length && crypto.timingSafeEqual(keyBuf, pbkdf2Buf)) {
        return true;
      }
    } catch {}

    return false;
  } catch {
    return false;
  }
}

interface TeacherSessionPayload {
  teacherId: string;
  username: string;
  name: string;
  department: string;
  exp: number;
}

function signTeacherToken(payload: Omit<TeacherSessionPayload, 'exp'>): string {
  const full: TeacherSessionPayload = {
    ...payload,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyTeacherToken(token: string): TeacherSessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as TeacherSessionPayload;
    if (!parsed.teacherId || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------
// Firestore REST API Helpers
// ---------------------------------------------------------
type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

function encodeFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  return fields;
}

function decodeFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) {
    const ms = Date.parse(val.timestampValue);
    return Number.isNaN(ms) ? val.timestampValue : { seconds: Math.floor(ms / 1000) };
  }
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFsValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFsDoc(doc: { name?: string; fields?: Record<string, FsValue> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function fsDocFullName(relativePath: string): string {
  return `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/${relativePath}`;
}

async function fsGetDoc(relativePath: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${FS_BASE}/${relativePath}?key=${FS_KEY}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore GET failed (${res.status}): ${text}`);
  }
  const json = (await res.json()) as { fields?: Record<string, FsValue> };
  return decodeFsDoc(json);
}

interface QueryFilter {
  field: string;
  op: 'EQUAL';
  value: string | boolean | number;
}

async function fsRunQuery(options: {
  parentRelativePath?: string;
  collectionId: string;
  filters?: QueryFilter[];
  orderByField?: string;
  orderDirection?: 'ASCENDING' | 'DESCENDING';
  limit?: number;
}): Promise<Record<string, unknown>[]> {
  const endpoint = options.parentRelativePath
    ? `${FS_BASE}/${options.parentRelativePath}:runQuery?key=${FS_KEY}`
    : `${FS_BASE}:runQuery?key=${FS_KEY}`;

  const filters = options.filters || [];
  let whereClause: unknown = undefined;
  if (filters.length === 1) {
    whereClause = {
      fieldFilter: {
        field: { fieldPath: filters[0].field },
        op: filters[0].op,
        value: encodeFsValue(filters[0].value),
      },
    };
  } else if (filters.length > 1) {
    whereClause = {
      compositeFilter: {
        op: 'AND',
        filters: filters.map((f) => ({
          fieldFilter: {
            field: { fieldPath: f.field },
            op: f.op,
            value: encodeFsValue(f.value),
          },
        })),
      },
    };
  }

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: options.collectionId }],
    limit: options.limit ?? 100,
  };
  if (whereClause) structuredQuery.where = whereClause;
  if (options.orderByField) {
    structuredQuery.orderBy = [
      {
        field: { fieldPath: options.orderByField },
        direction: options.orderDirection || 'ASCENDING',
      },
    ];
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore runQuery failed (${res.status}): ${text}`);
  }

  const rows = (await res.json()) as Array<{
    document?: { name?: string; fields?: Record<string, FsValue> };
  }>;

  return rows.filter((r) => Boolean(r.document)).map((r) => decodeFsDoc(r.document!));
}

async function fsCommit(writes: unknown[]): Promise<void> {
  // Firestore commit max 500 writes per request
  for (let i = 0; i < writes.length; i += 400) {
    const chunk = writes.slice(i, i + 400);
    const res = await fetch(`${FS_BASE}:commit?key=${FS_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Firestore commit failed (${res.status}): ${text}`);
    }
  }
}

interface AuthedTeacherRequest extends Request {
  teacher?: {
    id: string;
    username: string;
    name: string;
    department: string;
  };
}

async function requireTeacherAuth(
  req: AuthedTeacherRequest,
  res: Response,
  next: NextFunction,
) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const payload = verifyTeacherToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Teacher session expired or invalid. Please sign in again.' });
    return;
  }

  try {
    const doc = await fsGetDoc(`teachers/${payload.teacherId}`);
    if (!doc || doc.active !== true) {
      res.status(403).json({ error: 'This teacher account is inactive or no longer exists.' });
      return;
    }
    req.teacher = {
      id: String(doc.id),
      username: String(doc.username),
      name: String(doc.name),
      department: String(doc.department),
    };
    next();
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Auth check failed.' });
  }
}

// ---------------------------------------------------------
// Gemini MCQ Normalization & Schema
// ---------------------------------------------------------
interface GeneratedMcq {
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
}

function normalizeMcqList(raw: unknown): GeneratedMcq[] {
  if (!Array.isArray(raw)) return [];
  const result: GeneratedMcq[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const questionText = typeof obj.questionText === 'string' ? obj.questionText.trim() : '';
    const rawOptions = Array.isArray(obj.options) ? obj.options : [];
    const options = rawOptions
      .slice(0, 4)
      .map((o) => (typeof o === 'string' ? o.trim() : String(o ?? '').trim()))
      .filter((o) => o.length > 0);
    const correctIndexRaw = Number(obj.correctIndex);
    const correctIndex =
      Number.isInteger(correctIndexRaw) && correctIndexRaw >= 0 && correctIndexRaw <= 3
        ? correctIndexRaw
        : 0;
    const explanation =
      typeof obj.explanation === 'string' ? obj.explanation.trim().slice(0, 900) : '';

    if (questionText.length >= 2 && options.length === 4) {
      result.push({
        questionText: questionText.slice(0, 1900),
        options: [
          options[0].slice(0, 480),
          options[1].slice(0, 480),
          options[2].slice(0, 480),
          options[3].slice(0, 480),
        ],
        correctIndex,
        explanation,
      });
    }
  }
  return result;
}

const mcqResponseSchema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      questionText: {
        type: Type.STRING,
        description: 'The complete, unambiguous MCQ question stem.',
      },
      options: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Exactly 4 distinct answer choices (A, B, C, D) without prefix letters.',
      },
      correctIndex: {
        type: Type.INTEGER,
        description: 'Zero-based index (0, 1, 2, or 3) of the single correct option.',
      },
      explanation: {
        type: Type.STRING,
        description: 'Brief 1-2 sentence explanation of why the correct option is right.',
      },
    },
    required: ['questionText', 'options', 'correctIndex', 'explanation'],
  },
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '22mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Password hashing endpoint (scrypt)
  app.post('/api/auth/hash-password', (req: Request, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 3 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 3 and 128 characters.' });
      return;
    }
    const hash = hashPassword(password);
    res.json({ hash });
  });

  // Password verification endpoint (timingSafeEqual)
  app.post('/api/auth/verify-password', (req: Request, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const hash = typeof req.body?.hash === 'string' ? req.body.hash : '';
    if (password.length > 128 || hash.length > 256) {
      res.status(400).json({ valid: false, error: 'Invalid credentials payload.' });
      return;
    }
    const valid = verifyPassword(password, hash);
    res.json({ valid });
  });

  // ---------------------------------------------------------
  // Teacher Authentication & Portal APIs (Zero Google Popup)
  // ---------------------------------------------------------
  app.post('/api/teacher/login', async (req: Request, res: Response) => {
    try {
      const cleanUsername =
        typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!cleanUsername || !password) {
        res.status(400).json({ error: 'Enter both Username and Password.' });
        return;
      }

      const matches = await fsRunQuery({
        collectionId: 'teachers',
        filters: [
          { field: 'username', op: 'EQUAL', value: cleanUsername },
        ],
        limit: 5,
      });

      const teacher = matches.find(
        (t) => String(t.username || '').toLowerCase() === cleanUsername && t.active === true,
      );
      if (!teacher || typeof teacher.passwordHash !== 'string') {
        res.status(401).json({ error: 'Invalid username or account is inactive.' });
        return;
      }

      const valid = verifyPassword(password, teacher.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Incorrect password. Please verify with the Administrator.' });
        return;
      }

      const safeTeacher = {
        id: String(teacher.id),
        username: String(teacher.username),
        name: String(teacher.name),
        department: String(teacher.department),
        active: Boolean(teacher.active),
      };

      const token = signTeacherToken({
        teacherId: safeTeacher.id,
        username: safeTeacher.username,
        name: safeTeacher.name,
        department: safeTeacher.department,
      });

      res.json({ teacher: safeTeacher, token });
    } catch (err) {
      console.error('Teacher login error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed.' });
    }
  });

  app.get('/api/teacher/tests', requireTeacherAuth, async (req: AuthedTeacherRequest, res: Response) => {
    try {
      const teacher = req.teacher!;
      const tests = await fsRunQuery({
        collectionId: 'tests',
        filters: [{ field: 'teacherId', op: 'EQUAL', value: teacher.id }],
        limit: 100,
      });

      tests.sort((a, b) => {
        const at = (a.createdAt as { seconds?: number })?.seconds ?? 0;
        const bt = (b.createdAt as { seconds?: number })?.seconds ?? 0;
        return bt - at;
      });

      const passcodes: Record<string, string> = {};
      await Promise.all(
        tests.map(async (t) => {
          const testId = String(t.id);
          try {
            const sec = await fsGetDoc(`tests/${testId}/secrets/passcode`);
            if (sec && typeof sec.passcodePlain === 'string') {
              passcodes[testId] = sec.passcodePlain;
            }
          } catch {
            // Skip missing passcode secret
          }
        }),
      );

      res.json({ tests, passcodes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load tests.' });
    }
  });

  app.get(
    '/api/teacher/tests/:testId/questions',
    requireTeacherAuth,
    async (req: AuthedTeacherRequest, res: Response) => {
      try {
        const teacher = req.teacher!;
        const testId = String(req.params.testId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
        if (!testId) {
          res.status(400).json({ error: 'Invalid test ID.' });
          return;
        }
        const testDoc = await fsGetDoc(`tests/${testId}`);
        if (!testDoc || testDoc.teacherId !== teacher.id) {
          res.status(403).json({ error: 'Not authorized to access this test.' });
          return;
        }
        const questions = await fsRunQuery({
          parentRelativePath: `tests/${testId}`,
          collectionId: 'questions',
          orderByField: 'orderIndex',
          orderDirection: 'ASCENDING',
          limit: 200,
        });
        res.json({ questions });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load questions.' });
      }
    },
  );

  app.post('/api/teacher/tests', requireTeacherAuth, async (req: AuthedTeacherRequest, res: Response) => {
    try {
      const teacher = req.teacher!;
      const body = req.body || {};

      const editingTestId =
        typeof body.editingTestId === 'string' && body.editingTestId.trim()
          ? body.editingTestId.trim().replace(/[^a-zA-Z0-9_\-]/g, '')
          : null;
      const testCode = typeof body.testCode === 'string' ? body.testCode.trim().toUpperCase() : '';
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const targetClass = typeof body.targetClass === 'string' ? body.targetClass.trim() : '';
      const targetSection =
        typeof body.targetSection === 'string' && body.targetSection.trim()
          ? body.targetSection.trim()
          : 'All';
      const totalDurationMinutes = Math.min(300, Math.max(1, Number(body.totalDurationMinutes) || 15));
      const passingPercentage = Math.min(100, Math.max(1, Number(body.passingPercentage) || 50));
      const testPassword = typeof body.testPassword === 'string' ? body.testPassword.trim() : '';
      const isPublished = Boolean(body.isPublished);
      const rawQuestions: Record<string, unknown>[] = Array.isArray(body.questions)
        ? (body.questions as Record<string, unknown>[])
        : [];

      if (title.length < 2 || subject.length < 2 || !targetClass || testCode.length < 3) {
        res.status(400).json({ error: 'Complete Test Title, Subject, Class, and Test Code.' });
        return;
      }
      if (testPassword.length < 3) {
        res.status(400).json({ error: 'Test password must be at least 3 characters.' });
        return;
      }
      if (rawQuestions.length === 0 || rawQuestions.length > 200) {
        res.status(400).json({ error: 'Provide between 1 and 200 MCQ questions.' });
        return;
      }

      const sanitizedQuestions = rawQuestions.map((q, idx) => {
        const cleanId =
          typeof q.id === 'string' && /^[a-zA-Z0-9_\-]+$/.test(q.id)
            ? q.id.slice(0, 120)
            : `q_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        const questionText = String(q.questionText || '').trim().slice(0, 1950);
        const opts = Array.isArray(q.options)
          ? (q.options as unknown[]).slice(0, 4).map((o) => String(o || '').trim().slice(0, 490))
          : ([] as string[]);
        const correctIndex = Math.min(3, Math.max(0, Number(q.correctIndex) || 0));
        const sourceType = ['manual', 'ai', 'bulk', 'pdf'].includes(String(q.sourceType))
          ? String(q.sourceType)
          : 'manual';
        const explanation = String(q.explanation || '').trim().slice(0, 950);
        return { cleanId, questionText, opts, correctIndex, sourceType, explanation };
      });

      const invalidQ = sanitizedQuestions.findIndex(
        (q) => q.questionText.length < 2 || q.opts.length !== 4 || q.opts.some((o) => o.length < 1),
      );
      if (invalidQ !== -1) {
        res.status(400).json({
          error: `Question ${invalidQ + 1} must have a question stem (min 2 chars) and 4 non-empty options.`,
        });
        return;
      }

      const testId =
        editingTestId ||
        `tst_${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 8)}`;

      let existingCreatedAt: unknown = undefined;
      let existingOwnerUid = `teacher_${teacher.id}`;
      let existingQuestionIds: string[] = [];

      if (editingTestId) {
        const existing = await fsGetDoc(`tests/${editingTestId}`);
        if (!existing || existing.teacherId !== teacher.id) {
          res.status(403).json({ error: 'Not authorized to edit this test.' });
          return;
        }
        const rawRes = await fetch(`${FS_BASE}/tests/${editingTestId}?key=${FS_KEY}`);
        const rawJson = (await rawRes.json()) as { fields?: Record<string, FsValue> };
        existingCreatedAt = rawJson.fields?.createdAt;
        existingOwnerUid = String(existing.teacherOwnerUid || existingOwnerUid);

        const existingQs = await fsRunQuery({
          parentRelativePath: `tests/${editingTestId}`,
          collectionId: 'questions',
          limit: 200,
        });
        existingQuestionIds = existingQs.map((q) => String(q.id));
      }

      const passcodeHash = hashPassword(testPassword);
      const perQuestionSeconds = Math.min(
        3600,
        Math.max(5, Math.floor((totalDurationMinutes * 60) / sanitizedQuestions.length)),
      );

      // Test document write
      const testFields = encodeFsFields({
        id: testId,
        testCode,
        title: title.slice(0, 160),
        subject: subject.slice(0, 100),
        targetClass: targetClass.slice(0, 60),
        targetSection: targetSection.slice(0, 30),
        teacherId: teacher.id,
        teacherUsername: teacher.username,
        teacherName: teacher.name,
        teacherOwnerUid: existingOwnerUid,
        passcodeHash,
        totalDurationMinutes: Math.round(totalDurationMinutes),
        perQuestionSeconds: Math.round(perQuestionSeconds),
        questionCount: sanitizedQuestions.length,
        passingPercentage: Math.round(passingPercentage),
        isPublished,
      });

      const testTransforms: Array<{ fieldPath: string; setToServerValue: 'REQUEST_TIME' }> = [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];
      if (editingTestId && existingCreatedAt) {
        testFields.createdAt = existingCreatedAt as FsValue;
      } else {
        testTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
      }

      const testWrite = {
        update: {
          name: fsDocFullName(`tests/${testId}`),
          fields: testFields,
        },
        updateTransforms: testTransforms,
      };

      const subWrites: unknown[] = [];
      const deleteWrites: unknown[] = [];

      // Secret passcode doc
      subWrites.push({
        update: {
          name: fsDocFullName(`tests/${testId}/secrets/passcode`),
          fields: encodeFsFields({ passcodePlain: testPassword.slice(0, 100) }),
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });

      // Prepare deletions for old questions on edit
      for (const oldId of existingQuestionIds) {
        deleteWrites.push({
          delete: fsDocFullName(`tests/${testId}/questions/${oldId}`),
        });
      }

      // Write current questions
      sanitizedQuestions.forEach((q, idx) => {
        subWrites.push({
          update: {
            name: fsDocFullName(`tests/${testId}/questions/${q.cleanId}`),
            fields: encodeFsFields({
              id: q.cleanId,
              testId,
              orderIndex: idx,
              questionText: q.questionText,
              options: q.opts,
              correctIndex: q.correctIndex,
              explanation: q.explanation,
              sourceType: q.sourceType,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        });
      });

      // Commit parent test doc first when creating so Firestore rules `exists(.../tests/{testId})` pass.
      // When editing, commit old question deletions before re-creating so Firestore doesn't evaluate
      // same-path delete+update against `allow update` (which forbids modifying createdAt).
      if (!editingTestId) {
        await fsCommit([testWrite]);
        await fsCommit(subWrites);
      } else {
        if (deleteWrites.length > 0) {
          await fsCommit(deleteWrites);
        }
        await fsCommit([testWrite, ...subWrites]);
      }

      res.json({ testId, perQuestionSeconds });
    } catch (err) {
      console.error('Save test error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save test.' });
    }
  });

  app.patch(
    '/api/teacher/tests/:testId/publish',
    requireTeacherAuth,
    async (req: AuthedTeacherRequest, res: Response) => {
      try {
        const teacher = req.teacher!;
        const testId = String(req.params.testId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
        const rawRes = await fetch(`${FS_BASE}/tests/${testId}?key=${FS_KEY}`);
        if (!rawRes.ok) {
          res.status(404).json({ error: 'Test not found.' });
          return;
        }
        const rawJson = (await rawRes.json()) as { fields?: Record<string, FsValue> };
        const decoded = decodeFsDoc(rawJson);
        if (decoded.teacherId !== teacher.id) {
          res.status(403).json({ error: 'Not authorized to modify this test.' });
          return;
        }
        const nextPublished = !Boolean(decoded.isPublished);
        const updatedFields: Record<string, FsValue> = {
          ...(rawJson.fields || {}),
          isPublished: encodeFsValue(nextPublished),
        };
        delete updatedFields.updatedAt;

        await fsCommit([
          {
            update: {
              name: fsDocFullName(`tests/${testId}`),
              fields: updatedFields,
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ]);

        res.json({ isPublished: nextPublished });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update publish status.' });
      }
    },
  );

  app.delete(
    '/api/teacher/tests/:testId',
    requireTeacherAuth,
    async (req: AuthedTeacherRequest, res: Response) => {
      try {
        const teacher = req.teacher!;
        const testId = String(req.params.testId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
        const testDoc = await fsGetDoc(`tests/${testId}`);
        if (!testDoc || testDoc.teacherId !== teacher.id) {
          res.status(403).json({ error: 'Not authorized to delete this test.' });
          return;
        }

        const qs = await fsRunQuery({
          parentRelativePath: `tests/${testId}`,
          collectionId: 'questions',
          limit: 200,
        });

        const writes: unknown[] = qs.map((q) => ({
          delete: fsDocFullName(`tests/${testId}/questions/${String(q.id)}`),
        }));
        writes.push({ delete: fsDocFullName(`tests/${testId}/secrets/passcode`) });
        writes.push({ delete: fsDocFullName(`tests/${testId}`) });

        await fsCommit(writes);
        res.json({ deleted: true });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete test.' });
      }
    },
  );

  app.get(
    '/api/teacher/submissions',
    requireTeacherAuth,
    async (req: AuthedTeacherRequest, res: Response) => {
      try {
        const teacher = req.teacher!;
        const submissions = await fsRunQuery({
          collectionId: 'submissions',
          filters: [
            { field: 'teacherId', op: 'EQUAL', value: teacher.id },
          ],
          limit: 300,
        });

        const filteredSubs = submissions.filter((s) => s.status === 'submitted');
        filteredSubs.sort((a, b) => {
          const at = (a.submittedAt as { seconds?: number })?.seconds ?? 0;
          const bt = (b.submittedAt as { seconds?: number })?.seconds ?? 0;
          return bt - at;
        });

        res.json({ submissions: filteredSubs });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load submissions.' });
      }
    },
  );

  // ---------------------------------------------------------
  // Gemini AI MCQ Endpoints
  // ---------------------------------------------------------
  app.post('/api/gemini/generate-mcqs', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'Gemini API key is not configured in Settings > Secrets.' });
        return;
      }

      const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 300) : '';
      const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 120) : '';
      const difficulty = typeof req.body?.difficulty === 'string' ? req.body.difficulty.trim().slice(0, 40) : 'College Standard';
      const instructions = typeof req.body?.instructions === 'string' ? req.body.instructions.trim().slice(0, 500) : '';
      const rawCount = Number(req.body?.count);
      const count = Number.isInteger(rawCount) ? Math.min(Math.max(rawCount, 1), 25) : 5;

      if (!topic) {
        res.status(400).json({ error: 'Please provide a topic to generate MCQs.' });
        return;
      }

      const prompt = [
        `Generate exactly ${count} college-level multiple-choice questions (MCQs).`,
        subject ? `Subject: ${subject}` : '',
        `Topic: ${topic}`,
        `Difficulty: ${difficulty}`,
        instructions ? `Additional teacher instructions: ${instructions}` : '',
        'Each question must have exactly 4 distinct options (do NOT prefix options with A), B), C), D) inside the option string), one unambiguously correct answer index (0-3), and a concise explanation.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an experienced college professor and exam setter. Produce accurate, clear, academically rigorous MCQs with zero ambiguity.',
          responseMimeType: 'application/json',
          responseSchema: mcqResponseSchema,
        },
      });

      const parsed = JSON.parse((response.text ?? '[]').trim());
      const mcqs = normalizeMcqList(parsed);
      if (mcqs.length === 0) {
        res.status(502).json({ error: 'AI returned no valid MCQs. Please refine your topic and try again.' });
        return;
      }

      res.json({ mcqs });
    } catch (err) {
      console.error('Error generating MCQs:', err);
      const message = err instanceof Error ? err.message : 'Failed to generate MCQs.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gemini/parse-bulk-mcqs', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'Gemini API key is not configured in Settings > Secrets.' });
        return;
      }

      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
      if (!rawText || rawText.length > 50000) {
        res.status(400).json({ error: 'Please paste MCQ text (max 50,000 characters).' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Extract and structure every multiple-choice question from the following raw text. Preserve the original questions and options accurately. Strip option letter prefixes (like "A)", "a.", "(1)") from the option strings. If an answer key is missing for an item, infer the scientifically/academically correct answer.\n\nRAW TEXT:\n${rawText}`,
        config: {
          systemInstruction:
            'You are a precision exam-paper parser. Convert pasted MCQ text into clean structured JSON objects with 4 options each.',
          responseMimeType: 'application/json',
          responseSchema: mcqResponseSchema,
        },
      });

      const parsed = JSON.parse((response.text ?? '[]').trim());
      const mcqs = normalizeMcqList(parsed);
      if (mcqs.length === 0) {
        res.status(400).json({ error: 'Could not extract any 4-option MCQs from the pasted text.' });
        return;
      }

      res.json({ mcqs });
    } catch (err) {
      console.error('Error parsing bulk MCQs:', err);
      const message = err instanceof Error ? err.message : 'Failed to parse bulk MCQs.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gemini/extract-pdf-mcqs', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'Gemini API key is not configured in Settings > Secrets.' });
        return;
      }

      const pdfBase64 = typeof req.body?.pdfBase64 === 'string' ? req.body.pdfBase64.trim() : '';
      const mode = req.body?.mode === 'generate' ? 'generate' : 'extract';
      const rawCount = Number(req.body?.count);
      const count = Number.isInteger(rawCount) ? Math.min(Math.max(rawCount, 1), 30) : 10;
      const instructions = typeof req.body?.instructions === 'string' ? req.body.instructions.trim().slice(0, 400) : '';

      if (!pdfBase64) {
        res.status(400).json({ error: 'Missing PDF file payload.' });
        return;
      }
      if (pdfBase64.length > 21_000_000) {
        res.status(400).json({ error: 'PDF file is too large. Please upload a PDF under 15 MB.' });
        return;
      }

      const promptText =
        mode === 'extract'
          ? `Carefully read this PDF question paper and extract up to ${count} multiple-choice questions (MCQs) with their 4 options and correct answers. Strip prefix letters like A), B), C), D) from the option strings. ${instructions ? `Note: ${instructions}` : ''}`
          : `Read the attached PDF study material/notes and create exactly ${count} college-level MCQs testing key concepts from the document. Each question must have 4 options (without A/B/C/D prefixes), correctIndex (0-3), and a brief explanation. ${instructions ? `Note: ${instructions}` : ''}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBase64,
              },
            },
            {
              text: promptText,
            },
          ],
        },
        config: {
          systemInstruction:
            'You are an academic exam assistant that extracts or generates clean, accurate 4-option MCQs from PDF documents.',
          responseMimeType: 'application/json',
          responseSchema: mcqResponseSchema,
        },
      });

      const parsed = JSON.parse((response.text ?? '[]').trim());
      const mcqs = normalizeMcqList(parsed);
      if (mcqs.length === 0) {
        res.status(400).json({
          error:
            mode === 'extract'
              ? 'No structured 4-option MCQs were found in this PDF. Try switching mode to "Generate MCQs from PDF Notes".'
              : 'Could not generate MCQs from this PDF.',
        });
        return;
      }

      res.json({ mcqs });
    } catch (err) {
      console.error('Error processing PDF for MCQs:', err);
      const message = err instanceof Error ? err.message : 'Failed to process PDF.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NIMS Exam Portal server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

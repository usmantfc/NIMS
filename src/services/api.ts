import {
  DraftQuestion,
  QuestionRecord,
  SubmissionRecord,
  TeacherSessionUser,
  TestRecord,
} from '../types';

export class TeacherAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'TeacherAuthError';
    this.status = status;
  }
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function teacherLogin(
  username: string,
  password: string,
): Promise<{ teacher: TeacherSessionUser; token: string }> {
  const res = await fetch('/api/teacher/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error((data.error as string) || 'Teacher login failed.');
  }
  return {
    teacher: data.teacher as TeacherSessionUser,
    token: data.token as string,
  };
}

export async function fetchTeacherTests(
  token: string,
): Promise<{ tests: TestRecord[]; passcodes: Record<string, string> }> {
  const res = await fetch('/api/teacher/tests', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to load tests.');
  }
  return {
    tests: (data.tests as TestRecord[]) || [],
    passcodes: (data.passcodes as Record<string, string>) || {},
  };
}

export async function fetchTeacherTestQuestions(
  token: string,
  testId: string,
): Promise<QuestionRecord[]> {
  const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}/questions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to load questions.');
  }
  return (data.questions as QuestionRecord[]) || [];
}

export interface SaveTeacherTestPayload {
  editingTestId: string | null;
  testCode: string;
  title: string;
  subject: string;
  targetClass: string;
  targetSection: string;
  totalDurationMinutes: number;
  passingPercentage: number;
  testPassword: string;
  isPublished: boolean;
  questions: DraftQuestion[];
}

export async function saveTeacherTest(
  token: string,
  payload: SaveTeacherTestPayload,
): Promise<{ testId: string; perQuestionSeconds: number }> {
  const res = await fetch('/api/teacher/tests', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to save test.');
  }
  return {
    testId: data.testId as string,
    perQuestionSeconds: Number(data.perQuestionSeconds) || 0,
  };
}

export async function togglePublishTeacherTest(
  token: string,
  testId: string,
): Promise<{ isPublished: boolean }> {
  const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}/publish`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to update publish status.');
  }
  return { isPublished: Boolean(data.isPublished) };
}

export async function deleteTeacherTest(token: string, testId: string): Promise<void> {
  const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to delete test.');
  }
}

export async function fetchTeacherSubmissions(token: string): Promise<SubmissionRecord[]> {
  const res = await fetch('/api/teacher/submissions', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
    throw new Error((data.error as string) || 'Failed to load submissions.');
  }
  return (data.submissions as SubmissionRecord[]) || [];
}

export async function hashPassword(password: string): Promise<string> {
  try {
    const res = await fetch('/api/auth/hash-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await parseJsonSafe(res);
    if (res.ok && typeof data.hash === 'string') {
      return data.hash;
    }
  } catch {
    // Fallback client-side hash if API route is not available (e.g. static Vercel deployment)
  }

  const saltBytes = new Uint8Array(16);
  window.crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  const enc = new TextEncoder();
  const passwordKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations: 10000,
      hash: 'SHA-256',
    },
    passwordKey,
    256,
  );
  const derived = Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return `${salt}:${derived}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const res = await fetch('/api/auth/verify-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, hash }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error((data.error as string) || 'Failed to verify password.');
  }
  return Boolean(data.valid);
}

export interface GeneratedMcqPayload {
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
}

function toDraftQuestions(
  items: GeneratedMcqPayload[],
  sourceType: DraftQuestion['sourceType'],
): DraftQuestion[] {
  return items.map((item, idx) => ({
    id: `q_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    questionText: item.questionText,
    options: item.options,
    correctIndex: item.correctIndex,
    explanation: item.explanation || '',
    sourceType,
  }));
}

export async function generateMcqsWithAI(params: {
  topic: string;
  subject: string;
  difficulty: string;
  count: number;
  instructions?: string;
}): Promise<DraftQuestion[]> {
  const res = await fetch('/api/gemini/generate-mcqs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'AI MCQ generation failed.');
  }
  return toDraftQuestions(data.mcqs || [], 'ai');
}

export async function parseBulkMcqsWithAI(rawText: string): Promise<DraftQuestion[]> {
  const res = await fetch('/api/gemini/parse-bulk-mcqs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawText }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'AI bulk parser failed.');
  }
  return toDraftQuestions(data.mcqs || [], 'bulk');
}

export async function extractPdfMcqsWithAI(params: {
  pdfBase64: string;
  mode: 'extract' | 'generate';
  count: number;
  instructions?: string;
}): Promise<DraftQuestion[]> {
  const res = await fetch('/api/gemini/extract-pdf-mcqs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'PDF MCQ extraction failed.');
  }
  return toDraftQuestions(data.mcqs || [], 'pdf');
}

/**
 * Deterministic instant client-side bulk MCQ parser for standard copy-pasted formats:
 * 1. Question text...
 * A) Option 1
 * B) Option 2
 * C) Option 3
 * D) Option 4
 * Answer: B
 */
export function parseBulkMcqTextLocally(rawText: string): DraftQuestion[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);
  const blocks: string[][] = [];
  let currentBlock: string[] = [];

  const questionStartRe = /^(?:Q?\d+[\.\)\:]\s+|Question\s+\d+[\:\.]\s+)/i;

  for (const line of lines) {
    if (questionStartRe.test(line) && currentBlock.length > 0) {
      blocks.push(currentBlock);
      currentBlock = [line];
    } else {
      currentBlock.push(line);
    }
  }
  if (currentBlock.length > 0) {
    blocks.push(currentBlock);
  }

  const parsed: DraftQuestion[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const options: string[] = [];
    const questionLines: string[] = [];
    let correctIndex = -1;
    let explanation = '';

    for (const line of block) {
      const optMatch = line.match(/^(?:\(?([A-Da-d])\)?[\.\)\:]\s+)(.+)$/);
      const ansMatch = line.match(/^(?:Answer|Ans|Correct|Key)\s*[:\-]\s*\(?([A-Da-d1-4])\)?(?:\s*[-–]\s*(.+))?$/i);
      const expMatch = line.match(/^(?:Explanation|Reason|Note)\s*[:\-]\s*(.+)$/i);

      if (ansMatch) {
        const key = ansMatch[1].toUpperCase();
        if (key === 'A' || key === '1') correctIndex = 0;
        else if (key === 'B' || key === '2') correctIndex = 1;
        else if (key === 'C' || key === '3') correctIndex = 2;
        else if (key === 'D' || key === '4') correctIndex = 3;
        if (ansMatch[2]) explanation = ansMatch[2].trim();
      } else if (expMatch) {
        explanation = expMatch[1].trim();
      } else if (optMatch && options.length < 4) {
        let optText = optMatch[2].trim();
        if (/\*$|\[correct\]|\(correct\)/i.test(optText)) {
          correctIndex = options.length;
          optText = optText.replace(/\*$|\[correct\]|\(correct\)/gi, '').trim();
        }
        options.push(optText);
      } else if (options.length === 0) {
        questionLines.push(line.replace(questionStartRe, '').trim());
      }
    }

    const questionText = questionLines.join(' ').trim();
    if (questionText.length >= 2 && options.length === 4) {
      parsed.push({
        id: `q_${Date.now().toString(36)}_${bIdx}_${Math.random().toString(36).slice(2, 6)}`,
        questionText: questionText.slice(0, 1900),
        options: [
          options[0].slice(0, 480),
          options[1].slice(0, 480),
          options[2].slice(0, 480),
          options[3].slice(0, 480),
        ],
        correctIndex: correctIndex >= 0 && correctIndex <= 3 ? correctIndex : 0,
        explanation: explanation.slice(0, 900),
        sourceType: 'bulk',
      });
    }
  }

  return parsed;
}

export function generateShortId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-5);
  return `${prefix}_${ts}${rand}`;
}

export function shuffleQuestionsForStudent(
  questions: QuestionRecord[],
  seedString: string,
): QuestionRecord[] {
  if (questions.length <= 1) return [...questions];
  let h = 2166136261;
  for (let i = 0; i < seedString.length; i++) {
    h ^= seedString.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0 || 1;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [...questions];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

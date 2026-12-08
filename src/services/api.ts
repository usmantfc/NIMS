import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  DraftQuestion,
  QuestionRecord,
  SubmissionRecord,
  TeacherRecord,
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
  try {
    const res = await fetch('/api/teacher/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await parseJsonSafe(res);
    if (res.ok && data.teacher && data.token) {
      return {
        teacher: data.teacher as TeacherSessionUser,
        token: data.token as string,
      };
    }
  } catch {}

  const cleanUsername = username.trim().toLowerCase();
  const tSnap = await getDocs(
    query(collection(db, 'teachers'), where('username', '==', cleanUsername), limit(5)),
  );
  const teacherDoc = tSnap.docs.map((d) => d.data() as TeacherRecord).find((t) => t.active === true);
  if (!teacherDoc || typeof teacherDoc.passwordHash !== 'string') {
    throw new Error('Invalid username or account is inactive.');
  }

  const valid = await verifyPassword(password, teacherDoc.passwordHash);
  if (!valid) {
    throw new Error('Incorrect password. Please verify with the Administrator.');
  }

  const teacher: TeacherSessionUser = {
    id: teacherDoc.id,
    username: teacherDoc.username,
    name: teacherDoc.name,
    department: teacherDoc.department,
    active: teacherDoc.active,
  };
  const token = `client_tch_${teacher.id}_${Date.now()}`;
  return { teacher, token };
}

export async function fetchTeacherTests(
  token: string,
): Promise<{ tests: TestRecord[]; passcodes: Record<string, string> }> {
  try {
    const res = await fetch('/api/teacher/tests', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return {
        tests: (data.tests as TestRecord[]) || [],
        passcodes: (data.passcodes as Record<string, string>) || {},
      };
    }
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const teacherId = token.startsWith('client_tch_') ? token.split('_')[2] : '';
  const testsSnap = await getDocs(query(collection(db, 'tests'), limit(200)));
  const tests = testsSnap.docs
    .map((d) => d.data() as TestRecord)
    .filter((t) => !teacherId || t.teacherId === teacherId);
  tests.sort((a, b) => {
    const at = (a.createdAt as { seconds?: number })?.seconds ?? 0;
    const bt = (b.createdAt as { seconds?: number })?.seconds ?? 0;
    return bt - at;
  });

  const passcodes: Record<string, string> = {};
  await Promise.all(
    tests.map(async (t) => {
      try {
        const secSnap = await getDoc(doc(db, 'tests', t.id, 'secrets', 'passcode'));
        if (secSnap.exists()) {
          const sec = secSnap.data() as { passcodePlain?: string };
          if (sec.passcodePlain) passcodes[t.id] = sec.passcodePlain;
        }
      } catch {}
    }),
  );

  return { tests, passcodes };
}

export async function fetchTeacherTestQuestions(
  token: string,
  testId: string,
): Promise<QuestionRecord[]> {
  try {
    const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}/questions`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return (data.questions as QuestionRecord[]) || [];
    }
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const qSnap = await getDocs(
    query(collection(db, 'tests', testId, 'questions'), orderBy('orderIndex', 'asc'), limit(200)),
  );
  return qSnap.docs.map((d) => d.data() as QuestionRecord);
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
  teacherId?: string;
  teacherUsername?: string;
  teacherName?: string;
}

export async function saveTeacherTest(
  token: string,
  payload: SaveTeacherTestPayload,
): Promise<{ testId: string; perQuestionSeconds: number }> {
  try {
    const res = await fetch('/api/teacher/tests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return {
        testId: data.testId as string,
        perQuestionSeconds: Number(data.perQuestionSeconds) || 0,
      };
    }
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const teacherId =
    payload.teacherId ||
    (token.startsWith('client_tch_') ? token.split('_')[2] : 'teacher_fallback');
  const teacherUsername = payload.teacherUsername || 'teacher';
  const teacherName = payload.teacherName || 'Teacher';

  const testId =
    payload.editingTestId ||
    `tst_${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 8)}`;

  const passcodeHash = await hashPassword(payload.testPassword);
  const perQuestionSeconds = Math.min(
    3600,
    Math.max(5, Math.floor((payload.totalDurationMinutes * 60) / payload.questions.length)),
  );

  const now = serverTimestamp();
  const testData = {
    id: testId,
    testCode: payload.testCode.trim().toUpperCase(),
    title: payload.title.trim(),
    subject: payload.subject.trim(),
    targetClass: payload.targetClass.trim(),
    targetSection: payload.targetSection.trim() || 'All',
    teacherId,
    teacherUsername,
    teacherName,
    teacherOwnerUid: `teacher_${teacherId}`,
    passcodeHash,
    totalDurationMinutes: Number(payload.totalDurationMinutes),
    perQuestionSeconds,
    questionCount: payload.questions.length,
    passingPercentage: Number(payload.passingPercentage),
    isPublished: payload.isPublished,
    updatedAt: now,
    ...(payload.editingTestId ? {} : { createdAt: now }),
  };

  await setDoc(doc(db, 'tests', testId), testData, { merge: true });
  await setDoc(doc(db, 'tests', testId, 'secrets', 'passcode'), {
    passcodePlain: payload.testPassword.trim(),
    updatedAt: now,
  });

  const qSnap = await getDocs(collection(db, 'tests', testId, 'questions')).catch(() => null);
  if (qSnap) {
    await Promise.all(qSnap.docs.map((qd) => deleteDoc(qd.ref)));
  }

  await Promise.all(
    payload.questions.map((q, idx) =>
      setDoc(doc(db, 'tests', testId, 'questions', q.id), {
        id: q.id,
        testId,
        orderIndex: idx,
        questionText: q.questionText,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation || '',
        sourceType: q.sourceType || 'manual',
        createdAt: now,
      }),
    ),
  );

  return { testId, perQuestionSeconds };
}

export async function togglePublishTeacherTest(
  token: string,
  testId: string,
): Promise<{ isPublished: boolean }> {
  try {
    const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}/publish`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return { isPublished: Boolean(data.isPublished) };
    }
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const testRef = doc(db, 'tests', testId);
  const testSnap = await getDoc(testRef);
  if (!testSnap.exists()) throw new Error('Test not found.');
  const current = Boolean(testSnap.data().isPublished);
  const nextPublished = !current;
  await updateDoc(testRef, { isPublished: nextPublished, updatedAt: serverTimestamp() });
  return { isPublished: nextPublished };
}

export async function deleteTeacherTest(token: string, testId: string): Promise<void> {
  try {
    const res = await fetch(`/api/teacher/tests/${encodeURIComponent(testId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) return;
    const data = await parseJsonSafe(res);
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const qSnap = await getDocs(collection(db, 'tests', testId, 'questions')).catch(() => null);
  if (qSnap) {
    await Promise.all(qSnap.docs.map((qd) => deleteDoc(qd.ref)));
  }
  await deleteDoc(doc(db, 'tests', testId, 'secrets', 'passcode')).catch(() => {});
  await deleteDoc(doc(db, 'tests', testId));
}

export async function fetchTeacherSubmissions(token: string): Promise<SubmissionRecord[]> {
  try {
    const res = await fetch('/api/teacher/submissions', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return (data.submissions as SubmissionRecord[]) || [];
    }
    if (res.status === 401 || res.status === 403) {
      throw new TeacherAuthError((data.error as string) || 'Session expired.', res.status);
    }
  } catch (err) {
    if (err instanceof TeacherAuthError) throw err;
  }

  const teacherId = token.startsWith('client_tch_') ? token.split('_')[2] : '';
  const subSnap = await getDocs(query(collection(db, 'submissions'), limit(300)));
  const submissions = subSnap.docs
    .map((d) => d.data() as SubmissionRecord)
    .filter((s) => s.status === 'submitted' && (!teacherId || s.teacherId === teacherId));
  submissions.sort((a, b) => {
    const at = (a.submittedAt as { seconds?: number })?.seconds ?? 0;
    const bt = (b.submittedAt as { seconds?: number })?.seconds ?? 0;
    return bt - at;
  });
  return submissions;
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
  try {
    const res = await fetch('/api/auth/verify-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, hash }),
    });
    const data = await parseJsonSafe(res);
    if (res.ok) {
      return Boolean(data.valid);
    }
  } catch {}

  if (!hash) return true;
  if (hash === password) return true;
  const parts = hash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  try {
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

    return derived === keyHex;
  } catch {
    return false;
  }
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

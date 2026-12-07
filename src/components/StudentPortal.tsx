import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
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
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Edit2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Play,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { shuffleQuestionsForStudent, verifyPassword } from '../services/api';
import {
  QuestionRecord,
  StudentProfile,
  SubmissionRecord,
  TestRecord,
} from '../types';
import { ExamRoom } from './ExamRoom';

interface StudentPortalProps {
  user: User | null;
  authReady: boolean;
  onSignIn: () => Promise<void>;
  onExamStateChange: (active: boolean) => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  user,
  authReady,
  onSignIn,
  onExamStateChange,
}) => {
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState<boolean>(false);
  const [editingProfile, setEditingProfile] = useState<boolean>(false);

  // Profile form state
  const [name, setName] = useState('');
  const [className, setClassName] = useState('');
  const [section, setSection] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  // Published tests & student submissions
  const [publishedTests, setPublishedTests] = useState<TestRecord[]>([]);
  const [submissionsMap, setSubmissionsMap] = useState<Record<string, SubmissionRecord>>({});
  const [showAllClasses, setShowAllClasses] = useState(false);

  // Join by Test Code + Password form
  const [manualCode, setManualCode] = useState('');
  const [manualPassword, setManualPassword] = useState('');
  const [showManualPwd, setShowManualPwd] = useState(false);
  const [manualError, setManualError] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // Modal unlock for clicking a listed test
  const [unlockModalTest, setUnlockModalTest] = useState<TestRecord | null>(null);
  const [modalPassword, setModalPassword] = useState('');
  const [showModalPwd, setShowModalPwd] = useState(false);
  const [modalError, setModalError] = useState('');

  // Live clock for 2-hour exam reopen cooldown
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Active Exam session
  const [activeExam, setActiveExam] = useState<{
    test: TestRecord;
    questions: QuestionRecord[];
    submission: SubmissionRecord;
  } | null>(null);

  useEffect(() => {
    onExamStateChange(Boolean(activeExam));
  }, [activeExam, onExamStateChange]);

  const loadStudentData = useCallback(async () => {
    if (!authReady || !user) {
      setProfile(null);
      setPublishedTests([]);
      setSubmissionsMap({});
      return;
    }
    setLoadingProfile(true);
    try {
      const profSnap = await getDoc(doc(db, 'students', user.uid)).catch((err) =>
        handleFirestoreError(err, OperationType.GET, `students/${user.uid}`),
      );
      if (profSnap.exists()) {
        const p = profSnap.data() as StudentProfile;
        setProfile(p);
        setName(p.name);
        setClassName(p.className);
        setSection(p.section);
        setRollNo(p.rollNo);
      } else {
        setProfile(null);
        setName(user.displayName || '');
      }

      const [testsSnap, subsSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'tests'), where('isPublished', '==', true), limit(100)),
        ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'tests')),
        getDocs(
          query(collection(db, 'submissions'), where('studentUid', '==', user.uid), limit(100)),
        ).catch((err) => handleFirestoreError(err, OperationType.LIST, 'submissions')),
      ]);

      const testsList = testsSnap.docs.map((d) => d.data() as TestRecord);
      testsList.sort((a, b) => {
        const at = (a.createdAt as { seconds?: number })?.seconds ?? 0;
        const bt = (b.createdAt as { seconds?: number })?.seconds ?? 0;
        return bt - at;
      });
      setPublishedTests(testsList);

      const sMap: Record<string, SubmissionRecord> = {};
      subsSnap.docs.forEach((d) => {
        const sub = d.data() as SubmissionRecord;
        sMap[sub.testId] = sub;
      });
      setSubmissionsMap(sMap);
    } finally {
      setLoadingProfile(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    loadStudentData();
  }, [loadStudentData]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setProfileError('');

    const cleanName = name.trim();
    const cleanClass = className.trim();
    const cleanSection = section.trim();
    const cleanRoll = rollNo.trim();

    if (cleanName.length < 2 || !cleanClass || !cleanSection || !cleanRoll) {
      setProfileError('Please complete your Name, Class, Section, and Roll No.');
      return;
    }

    setSavingProfile(true);
    try {
      const now = serverTimestamp();
      if (profile) {
        await updateDoc(doc(db, 'students', user.uid), {
          name: cleanName,
          className: cleanClass,
          section: cleanSection,
          rollNo: cleanRoll,
          updatedAt: now,
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `students/${user.uid}`),
        );
      } else {
        await setDoc(doc(db, 'students', user.uid), {
          uid: user.uid,
          name: cleanName,
          email: (user.email || '').toLowerCase(),
          className: cleanClass,
          section: cleanSection,
          rollNo: cleanRoll,
          createdAt: now,
          updatedAt: now,
        }).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `students/${user.uid}`),
        );
      }
      setEditingProfile(false);
      await loadStudentData();
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to save student profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

  const getSubmittedAtMillis = (sub: SubmissionRecord | undefined): number | null => {
    if (!sub) return null;
    const ts = sub.submittedAt as { toMillis?: () => number; seconds?: number } | undefined;
    if (!ts) return null;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    return null;
  };

  const getReopenInfo = useCallback(
    (sub: SubmissionRecord | undefined) => {
      if (!sub || sub.status !== 'submitted') {
        return { isLocked: false, canReopen: false, remainingMs: 0 };
      }
      const subMs = getSubmittedAtMillis(sub);
      if (subMs === null) {
        return { isLocked: true, canReopen: false, remainingMs: TWO_HOURS_MS };
      }
      const elapsed = nowMs - subMs;
      if (elapsed >= TWO_HOURS_MS) {
        return { isLocked: false, canReopen: true, remainingMs: 0 };
      }
      return { isLocked: true, canReopen: false, remainingMs: TWO_HOURS_MS - elapsed };
    },
    [TWO_HOURS_MS, nowMs],
  );

  const formatCooldown = (ms: number) => {
    const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
    const hrs = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  };

  const launchTestWithPassword = async (
    test: TestRecord,
    enteredPassword: string,
    setErr: (msg: string) => void,
  ) => {
    if (!user || !profile) return;
    setErr('');
    setUnlocking(true);
    try {
      const existingSub = submissionsMap[test.id];
      const reopenInfo = getReopenInfo(existingSub);
      if (existingSub && existingSub.status === 'submitted' && reopenInfo.isLocked) {
        setErr(
          `You have already completed this exam. It will reopen after 2 hours (in ${formatCooldown(reopenInfo.remainingMs)}).`,
        );
        return;
      }

      let valid = true;
      if (test.passcodeHash) {
        try {
          valid = await verifyPassword(enteredPassword.trim(), test.passcodeHash);
        } catch {
          valid = enteredPassword.trim() === test.passcodeHash;
        }
      }
      if (!valid) {
        setErr('Incorrect test password. Please verify the password with your teacher.');
        return;
      }

      const qSnap = await getDocs(
        query(
          collection(db, 'tests', test.id, 'questions'),
          orderBy('orderIndex', 'asc'),
          limit(200),
        ),
      ).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, `tests/${test.id}/questions`),
      );
      const orderedQuestions = qSnap.docs.map((d) => d.data() as QuestionRecord);
      if (orderedQuestions.length === 0) {
        setErr('This test does not contain any questions yet.');
        return;
      }
      const questions = shuffleQuestionsForStudent(orderedQuestions, `${test.id}_${user.uid}`);

      const submissionId = `${test.id}_${user.uid}`;
      let submissionRecord = existingSub;

      if (!submissionRecord) {
        const now = serverTimestamp();
        const initialAnswers = new Array(questions.length).fill(-1);
        const newPayload = {
          id: submissionId,
          testId: test.id,
          testTitle: test.title,
          subject: test.subject,
          teacherId: test.teacherId,
          teacherUsername: test.teacherUsername,
          teacherOwnerUid: test.teacherOwnerUid,
          studentUid: user.uid,
          studentName: profile.name,
          studentEmail: profile.email,
          studentClass: profile.className,
          studentSection: profile.section,
          studentRollNo: profile.rollNo,
          answers: initialAnswers,
          score: 0,
          totalQuestions: questions.length,
          percentage: 0,
          correctCount: 0,
          wrongCount: 0,
          unansweredCount: questions.length,
          warningsCount: 0,
          currentQuestionIndex: 0,
          status: 'in_progress' as const,
          submissionReason: 'in_progress' as const,
          startedAt: now,
          submittedAt: now,
          updatedAt: now,
        };
        await setDoc(doc(db, 'submissions', submissionId), newPayload).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `submissions/${submissionId}`),
        );
        submissionRecord = newPayload;
      } else if (existingSub && existingSub.status === 'submitted' && reopenInfo.canReopen) {
        const now = serverTimestamp();
        const initialAnswers = new Array(questions.length).fill(-1);
        const resetFields = {
          testTitle: test.title,
          subject: test.subject,
          studentName: profile.name,
          studentClass: profile.className,
          studentSection: profile.section,
          studentRollNo: profile.rollNo,
          answers: initialAnswers,
          score: 0,
          totalQuestions: questions.length,
          percentage: 0,
          correctCount: 0,
          wrongCount: 0,
          unansweredCount: questions.length,
          warningsCount: 0,
          currentQuestionIndex: 0,
          status: 'in_progress' as const,
          submissionReason: 'in_progress' as const,
          startedAt: now,
          submittedAt: now,
          updatedAt: now,
        };
        await updateDoc(doc(db, 'submissions', submissionId), resetFields).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `submissions/${submissionId}`),
        );
        submissionRecord = {
          ...existingSub,
          ...resetFields,
        };
      }

      // Attempt fullscreen for distraction-free exam
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }

      setUnlockModalTest(null);
      setModalPassword('');
      setManualPassword('');
      setActiveExam({ test, questions, submission: submissionRecord });
    } catch (err) {
      setErr(err instanceof Error ? err.message : 'Unable to start exam.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError('');
    const code = manualCode.trim().toUpperCase();
    if (!code || !manualPassword) {
      setManualError('Enter both Test Code and Test Password.');
      return;
    }
    const found = publishedTests.find((t) => t.testCode.toUpperCase() === code);
    if (!found) {
      setManualError(`No published test found with code "${code}".`);
      return;
    }
    await launchTestWithPassword(found, manualPassword, setManualError);
  };

  const visibleTests = useMemo(() => {
    if (!profile || showAllClasses) return publishedTests;
    const myClass = profile.className.trim().toLowerCase();
    return publishedTests.filter(
      (t) => t.targetClass.trim().toLowerCase() === myClass,
    );
  }, [publishedTests, profile, showAllClasses]);

  const completedHistory = useMemo(() => {
    return Object.values(submissionsMap)
      .filter((s) => s.status === 'submitted')
      .sort((a, b) => {
        const at = (a.submittedAt as { seconds?: number })?.seconds ?? 0;
        const bt = (b.submittedAt as { seconds?: number })?.seconds ?? 0;
        return bt - at;
      });
  }, [submissionsMap]);

  if (activeExam) {
    return (
      <ExamRoom
        test={activeExam.test}
        questions={activeExam.questions}
        initialSubmission={activeExam.submission}
        onExitExam={() => {
          setActiveExam(null);
          loadStudentData();
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 text-center text-sm text-slate-500">
        Loading student portal...
      </div>
    );
  }

  // Unauthenticated Landing + Gmail Sign-In
  if (!user) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="inline-flex items-center gap-3">
              <span className="w-11 h-12 overflow-hidden flex items-center justify-center shrink-0">
                <img
                  src="/assets/aistudio/Logos-removebg-preview_7bf6cac8.png"
                  alt="NIMS Exam Portal Logo"
                  className="w-11 h-auto max-w-none -translate-y-[4%]"
                />
              </span>
              <p className="text-xs font-semibold text-blue-700">
                NIMS Exam Portal · Online Examination System
              </p>
            </div>
            <h1 className="font-display text-3xl sm:text-5xl font-bold text-slate-900 leading-tight text-balance">
              Proctored online examinations with verifiable student records.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
              Sign in with your Gmail account, register your Class, Section, and Roll Number, and
              unlock tests assigned by your faculty using the test code and password.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Student Sign In with Gmail
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-7 flex flex-col justify-between space-y-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 mb-4">
                Examination Integrity & Timing Rules
              </h2>
              <div className="space-y-4 text-sm text-slate-600">
                <div className="flex items-start gap-3">
                  <Clock className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                  <div>
                    <p className="font-medium text-slate-900">Equal Per-Question Timer</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Total test duration is divided equally across every MCQ with automatic advance
                      when time expires.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                  <div>
                    <p className="font-medium text-slate-900">Active Anti-Cheat Monitoring</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Switching tabs or leaving the exam screen triggers a first warning; a second
                      violation immediately auto-submits the test.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Lock className="w-4 h-4 text-blue-700 shrink-0 mt-1" />
                  <div>
                    <p className="font-medium text-slate-900">Password-Protected Assessments</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Each test is unlocked only with the password provided by your subject teacher.
                    </p>
                  </div>
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-400 border-t border-slate-100 pt-4">
              Faculty members can sign in via the Teacher Portal tab.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (loadingProfile) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 text-center text-sm text-slate-500">
        Loading your student profile...
      </div>
    );
  }

  // Student Registration / Profile Edit Form
  if (!profile || editingProfile) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <p className="text-xs font-medium text-blue-700 mb-1">
            Gmail Verified · {user.email}
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900 mb-2">
            {profile ? 'Update Student Academic Profile' : 'Complete Your Student Account'}
          </h1>
          <p className="text-xs text-slate-500 mb-6">
            Your Name, Class, Section, and Roll Number are attached to every exam report sent to your
            teachers.
          </p>

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Student Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Verified Gmail ID
              </label>
              <input
                type="email"
                disabled
                value={user.email || ''}
                className="w-full px-3 py-2.5 text-sm bg-slate-50 text-slate-500 border border-slate-200 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Class
                </label>
                <input
                  type="text"
                  required
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="e.g. BSCS-2"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Section
                </label>
                <input
                  type="text"
                  required
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="e.g. A"
                  className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Roll No
                </label>
                <input
                  type="text"
                  required
                  value={rollNo}
                  onChange={(e) => setRollNo(e.target.value)}
                  placeholder="e.g. 2026-CS-42"
                  className="w-full px-3 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {profileError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {profileError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              {profile && (
                <button
                  type="button"
                  onClick={() => setEditingProfile(false)}
                  className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {savingProfile ? 'Saving Profile...' : 'Save Student Profile'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Authenticated Student Dashboard
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Student Profile Summary Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-blue-700 mb-1">
            Registered Student · {profile.email}
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900">{profile.name}</h1>
          <p className="text-xs text-slate-600 mt-1 font-mono-tabular">
            Class: {profile.className} · Section: {profile.section} · Roll No: {profile.rollNo}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditingProfile(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg self-start sm:self-center cursor-pointer"
        >
          <Edit2 className="w-3.5 h-3.5" />
          Edit Class / Roll No
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Join Test Directly by Code & Password */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Unlock Test by Code
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter the Test Code and Password announced by your teacher.
            </p>
          </div>

          <form onSubmit={handleJoinByCode} autoComplete="off" className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Test Code
              </label>
              <input
                type="text"
                name="exam_access_code"
                autoComplete="off"
                data-lpignore="true"
                data-1p-ignore="true"
                required
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                placeholder="e.g. TST-4821"
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Test Password
              </label>
              <div className="relative">
                <input
                  type="text"
                  name="exam_unlock_pin"
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  value={manualPassword}
                  onChange={(e) => setManualPassword(e.target.value)}
                  placeholder="Enter test password"
                  className={`w-full pl-3 pr-9 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                    showManualPwd ? '' : 'masked-pin'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowManualPwd((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showManualPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {manualError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {manualError}
              </p>
            )}

            <button
              type="submit"
              disabled={unlocking}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {unlocking ? 'Verifying...' : 'Unlock & Start Exam'}
            </button>
          </form>
        </section>

        {/* Published Tests List */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Available Examinations
              </h2>
              <p className="text-xs text-slate-500">
                {showAllClasses
                  ? 'Showing all published college assessments'
                  : `Filtered for Class ${profile.className}`}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setShowAllClasses(false)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  !showAllClasses ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                My Class ({profile.className})
              </button>
              <button
                type="button"
                onClick={() => setShowAllClasses(true)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  showAllClasses ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                All Classes
              </button>
            </div>
          </div>

          {visibleTests.length === 0 ? (
            <div className="py-10 text-center">
              <BookOpen className="w-7 h-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-900 mb-1">
                No published tests for {profile.className} yet
              </p>
              <p className="text-xs text-slate-500">
                Ask your teacher for the Test Code & Password, or switch to &quot;All Classes&quot; above.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleTests.map((t) => {
                const sub = submissionsMap[t.id];
                const isDone = sub?.status === 'submitted';
                const inProgress = sub?.status === 'in_progress';
                const reopenInfo = getReopenInfo(sub);

                return (
                  <div
                    key={t.id}
                    className="border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {t.testCode}
                        </span>
                        <span>
                          Class {t.targetClass} · Sec {t.targetSection}
                        </span>
                      </div>
                      <h3 className="font-display text-base font-bold text-slate-900">
                        {t.title}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {t.subject} · {t.teacherName}
                      </p>
                      <div className="flex items-center gap-4 text-xs text-slate-600 mt-3 pt-3 border-t border-slate-100 font-mono-tabular">
                        <span>{t.questionCount} MCQs</span>
                        <span>·</span>
                        <span>{t.totalDurationMinutes} min</span>
                        <span>·</span>
                        <span className="text-blue-700 font-semibold">
                          {t.perQuestionSeconds}s/Q
                        </span>
                      </div>
                    </div>

                    {isDone && reopenInfo.isLocked ? (
                      <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100">
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Score: {sub.score}/{sub.totalQuestions} ({sub.percentage}%)
                        </span>
                        <span className="font-mono-tabular text-amber-700 font-medium">
                          Reopens in {formatCooldown(reopenInfo.remainingMs)}
                        </span>
                      </div>
                    ) : isDone && reopenInfo.canReopen ? (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600">
                            Previous: {sub.score}/{sub.totalQuestions} ({sub.percentage}%)
                          </span>
                          <span className="text-emerald-700 font-semibold">Reopened</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setUnlockModalTest(t);
                            setModalPassword('');
                            setShowModalPwd(false);
                            setModalError('');
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retake Exam (Enter Password)
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setUnlockModalTest(t);
                          setModalPassword('');
                          setShowModalPwd(false);
                          setModalError('');
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {inProgress ? 'Resume Exam (Enter Password)' : 'Enter Password & Start'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Student Completed Exam History */}
      {completedHistory.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-slate-900">
              My Completed Assessments
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                  <th className="py-3 px-4">Test Title</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">Score</th>
                  <th className="py-3 px-4 text-right">Percentage</th>
                  <th className="py-3 px-4">Integrity</th>
                  <th className="py-3 px-4">Reopen Window</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {completedHistory.map((s) => {
                  const info = getReopenInfo(s);
                  return (
                    <tr key={s.id}>
                      <td className="py-3 px-4 font-medium text-slate-900">{s.testTitle}</td>
                      <td className="py-3 px-4 text-slate-600">{s.subject}</td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                        {s.score} / {s.totalQuestions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-blue-700">
                        {s.percentage}%
                      </td>
                      <td className="py-3 px-4">
                        {s.submissionReason === 'anti_cheat_auto_submit' ? (
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Auto-Submitted (Screen Switch)
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Completed</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular">
                        {info.canReopen ? (
                          <span className="text-emerald-700 font-medium">Reopened (Ready)</span>
                        ) : (
                          <span className="text-amber-700">
                            Reopens in {formatCooldown(info.remainingMs)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Password Unlock & Rules Modal */}
      {unlockModalTest && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-5">
            <div>
              <p className="text-xs font-mono-tabular text-blue-700 font-semibold">
                {unlockModalTest.testCode} · {unlockModalTest.subject}
              </p>
              <h3 className="font-display text-lg font-bold text-slate-900 mt-0.5">
                {unlockModalTest.title}
              </h3>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">Before You Begin:</p>
              <p>
                · Equal Timer: <strong>{unlockModalTest.perQuestionSeconds}s per question</strong> (
                {unlockModalTest.questionCount} MCQs total).
              </p>
              <p>· Auto-Next: Expired questions advance automatically.</p>
              <p>· Randomized Order: Questions appear in a unique shuffled order for each student.</p>
              <p>
                · Anti-Cheat: 1st tab/window change gives a warning; 2nd change immediately
                auto-submits your test.
              </p>
            </div>

            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                launchTestWithPassword(unlockModalTest, modalPassword, setModalError);
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Enter Test Password
                </label>
                <div className="relative">
                  <input
                    type="text"
                    name="modal_exam_unlock_pin"
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    required
                    autoFocus
                    value={modalPassword}
                    onChange={(e) => setModalPassword(e.target.value)}
                    placeholder="Password from your teacher"
                    className={`w-full pl-3 pr-9 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                      showModalPwd ? '' : 'masked-pin'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showModalPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {modalError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {modalError}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUnlockModalTest(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={unlocking}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {unlocking ? 'Unlocking...' : 'Start Exam Now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

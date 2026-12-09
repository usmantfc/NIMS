import React, { useCallback, useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ProctoringLogEntry,
  QuestionRecord,
  SubmissionReason,
  SubmissionRecord,
  TestRecord,
} from '../types';

interface ExamRoomProps {
  test: TestRecord;
  questions: QuestionRecord[];
  initialSubmission: SubmissionRecord;
  onExitExam: (completedSubmission: SubmissionRecord) => void;
}

export const ExamRoom: React.FC<ExamRoomProps> = ({
  test,
  questions,
  initialSubmission,
  onExitExam,
}) => {
  const [currentIndex, setCurrentIndex] = useState<number>(
    Math.min(initialSubmission.currentQuestionIndex || 0, Math.max(0, questions.length - 1)),
  );
  const [answers, setAnswers] = useState<number[]>(() => {
    const base = new Array(questions.length).fill(-1);
    if (Array.isArray(initialSubmission.answers)) {
      initialSubmission.answers.forEach((val, idx) => {
        if (idx < base.length && typeof val === 'number') {
          base[idx] = val;
        }
      });
    }
    return base;
  });
  const [secondsLeft, setSecondsLeft] = useState<number>(test.perQuestionSeconds);
  const [warningsCount, setWarningsCount] = useState<number>(
    initialSubmission.warningsCount || 0,
  );
  const [proctoringLogs, setProctoringLogs] = useState<ProctoringLogEntry[]>(
    initialSubmission.proctoringLogs || [],
  );
  const [showWarningModal, setShowWarningModal] = useState<boolean>(false);
  const [finalResult, setFinalResult] = useState<SubmissionRecord | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const answersRef = useRef<number[]>(answers);
  answersRef.current = answers;

  const currentIndexRef = useRef<number>(currentIndex);
  currentIndexRef.current = currentIndex;

  const warningsRef = useRef<number>(warningsCount);
  warningsRef.current = warningsCount;

  const proctoringLogsRef = useRef<ProctoringLogEntry[]>(proctoringLogs);
  proctoringLogsRef.current = proctoringLogs;

  const isFinishedRef = useRef<boolean>(false);
  const lastViolationTsRef = useRef<number>(0);
  const examMountedAtRef = useRef<number>(Date.now());
  const showWarningModalRef = useRef<boolean>(showWarningModal);
  showWarningModalRef.current = showWarningModal;

  const getAnswerSlot = useCallback(
    (q: QuestionRecord | undefined, fallbackIdx: number) =>
      typeof q?.orderIndex === 'number' && q.orderIndex >= 0 && q.orderIndex < questions.length
        ? q.orderIndex
        : fallbackIdx,
    [questions.length],
  );

  const currentQuestion = questions[currentIndex];
  const selectedOption = answers[getAnswerSlot(currentQuestion, currentIndex)] ?? -1;

  const persistProgress = useCallback(
    async (
      nextAnswers: number[],
      nextIdx: number,
      nextWarnings: number,
      nextLogs?: ProctoringLogEntry[],
    ) => {
      if (isFinishedRef.current) return;
      try {
        await updateDoc(doc(db, 'submissions', initialSubmission.id), {
          answers: nextAnswers,
          currentQuestionIndex: nextIdx,
          warningsCount: nextWarnings,
          ...(nextLogs ? { proctoringLogs: nextLogs } : {}),
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `submissions/${initialSubmission.id}`),
        );
      } catch {
        // Non-fatal progress sync error
      }
    },
    [initialSubmission.id],
  );

  const logProctoringEvent = useCallback(
    (
      type: ProctoringLogEntry['type'],
      details: string,
    ) => {
      if (isFinishedRef.current) return;
      const newEntry: ProctoringLogEntry = {
        id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        details,
        timestamp: Date.now(),
      };
      const nextLogs = [...proctoringLogsRef.current, newEntry];
      proctoringLogsRef.current = nextLogs;
      setProctoringLogs(nextLogs);
      persistProgress(answersRef.current, currentIndexRef.current, warningsRef.current, nextLogs);
    },
    [persistProgress],
  );

  const computeAndSubmit = useCallback(
    async (
      reason: Exclude<SubmissionReason, 'in_progress'>,
      finalAnswers: number[],
      finalWarnings: number,
      finalIdx: number,
    ) => {
      if (isFinishedRef.current) return;
      isFinishedRef.current = true;
      setSubmitting(true);
      setShowWarningModal(false);

      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }

      let correctCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;

      questions.forEach((q, idx) => {
        const chosen = finalAnswers[getAnswerSlot(q, idx)] ?? -1;
        if (chosen === -1) {
          unansweredCount++;
        } else if (chosen === q.correctIndex) {
          correctCount++;
        } else {
          wrongCount++;
        }
      });

      const totalQuestions = questions.length;
      const percentage =
        totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 1000) / 10 : 0;

      try {
        await updateDoc(doc(db, 'submissions', initialSubmission.id), {
          answers: finalAnswers,
          score: correctCount,
          correctCount,
          wrongCount,
          unansweredCount,
          percentage,
          warningsCount: finalWarnings,
          currentQuestionIndex: finalIdx,
          status: 'submitted',
          submissionReason: reason,
          proctoringLogs: proctoringLogsRef.current,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, `submissions/${initialSubmission.id}`),
        );

        const completed: SubmissionRecord = {
          ...initialSubmission,
          answers: finalAnswers,
          score: correctCount,
          correctCount,
          wrongCount,
          unansweredCount,
          percentage,
          warningsCount: finalWarnings,
          currentQuestionIndex: finalIdx,
          status: 'submitted',
          submissionReason: reason,
          proctoringLogs: proctoringLogsRef.current,
        };
        setFinalResult(completed);
      } finally {
        setSubmitting(false);
      }
    },
    [getAnswerSlot, initialSubmission, questions],
  );

  const handleAdvanceQuestion = useCallback(
    (triggeredByTimeout: boolean) => {
      if (isFinishedRef.current) return;
      const idx = currentIndexRef.current;
      const currentAnswers = [...answersRef.current];

      if (idx + 1 < questions.length) {
        const nextIdx = idx + 1;
        setCurrentIndex(nextIdx);
        setSecondsLeft(test.perQuestionSeconds);
        persistProgress(currentAnswers, nextIdx, warningsRef.current, proctoringLogsRef.current);
      } else {
        computeAndSubmit(
          triggeredByTimeout ? 'time_expired' : 'completed',
          currentAnswers,
          warningsRef.current,
          idx,
        );
      }
    },
    [computeAndSubmit, persistProgress, questions.length, test.perQuestionSeconds],
  );

  // Per-question 1-second countdown timer
  useEffect(() => {
    if (finalResult) return;
    const timer = window.setInterval(() => {
      if (isFinishedRef.current) return;
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.setTimeout(() => handleAdvanceQuestion(true), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [finalResult, handleAdvanceQuestion]);

  // Anti-Cheating Screen / Tab / Window Switch Monitor & Proctoring Event Loggers
  useEffect(() => {
    if (finalResult) return;
    let blurConfirmTimer: number | undefined;
    let resizeTimer: number | undefined;

    const triggerViolation = (type: ProctoringLogEntry['type'], details: string) => {
      if (isFinishedRef.current || showWarningModalRef.current) return;
      const now = Date.now();
      if (now - lastViolationTsRef.current < 2000) {
        return;
      }
      lastViolationTsRef.current = now;

      logProctoringEvent(type, details);

      const nextWarnings = warningsRef.current + 1;
      warningsRef.current = nextWarnings;
      setWarningsCount(nextWarnings);

      if (nextWarnings === 1) {
        setShowWarningModal(true);
        persistProgress(
          answersRef.current,
          currentIndexRef.current,
          1,
          proctoringLogsRef.current,
        );
      } else {
        computeAndSubmit(
          'anti_cheat_auto_submit',
          answersRef.current,
          nextWarnings,
          currentIndexRef.current,
        );
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        triggerViolation('tab_switch', 'Student switched browser tab or minimized window');
      }
    };

    const handleBlur = () => {
      if (Date.now() - examMountedAtRef.current < 5000) {
        return;
      }
      if (blurConfirmTimer) window.clearTimeout(blurConfirmTimer);
      blurConfirmTimer = window.setTimeout(() => {
        if (!isFinishedRef.current && !showWarningModalRef.current && (document.hidden || !document.hasFocus())) {
          triggerViolation('window_blur', 'Window lost focus (possible background app or alt-tab)');
        }
      }, 450);
    };

    const handleFocus = () => {
      if (blurConfirmTimer) {
        window.clearTimeout(blurConfirmTimer);
        blurConfirmTimer = undefined;
      }
    };

    const handleResize = () => {
      if (Date.now() - examMountedAtRef.current < 5000) return;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (isFinishedRef.current) return;
        const w = window.innerWidth;
        const h = window.innerHeight;
        // Log window resize attempt (e.g., split screen / resizing browser)
        logProctoringEvent('window_resize', `Window resized to ${w}x${h} pixels`);
      }, 1000);
    };

    const handleCopyPaste = (e: ClipboardEvent | Event) => {
      e.preventDefault();
      logProctoringEvent('copy_paste_attempt', 'Attempted copy, paste, cut, or right-click context menu');
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      logProctoringEvent('copy_paste_attempt', 'Attempted right-click context menu');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isFinishedRef.current) return;
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) &&
          ['c', 'v', 'x', 'p', 's', 'u'].includes(e.key.toLowerCase())) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(e.key.toLowerCase()))
      ) {
        e.preventDefault();
        logProctoringEvent(
          'keyboard_shortcut',
          `Restricted shortcut attempted: ${e.ctrlKey ? 'Ctrl+' : ''}${e.metaKey ? 'Cmd+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key.toUpperCase()}`
        );
      }
      // Quick numeric/letter option selection
      if (!showWarningModalRef.current) {
        const keyMap: Record<string, number> = {
          '1': 0,
          '2': 1,
          '3': 2,
          '4': 3,
          a: 0,
          b: 1,
          c: 2,
          d: 3,
        };
        const mapped = keyMap[e.key.toLowerCase()];
        if (mapped !== undefined) {
          const idx = currentIndexRef.current;
          const slot = getAnswerSlot(questions[idx], idx);
          setAnswers((prev) => {
            const copy = [...prev];
            copy[slot] = mapped;
            return copy;
          });
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('resize', handleResize);
    document.addEventListener('copy', handleCopyPaste);
    document.addEventListener('paste', handleCopyPaste);
    document.addEventListener('cut', handleCopyPaste);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      if (blurConfirmTimer) window.clearTimeout(blurConfirmTimer);
      if (resizeTimer) window.clearTimeout(resizeTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('copy', handleCopyPaste);
      document.removeEventListener('paste', handleCopyPaste);
      document.removeEventListener('cut', handleCopyPaste);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [computeAndSubmit, finalResult, getAnswerSlot, logProctoringEvent, persistProgress, questions]);

  const handleSelectOption = (optIndex: number) => {
    if (isFinishedRef.current) return;
    const slot = getAnswerSlot(currentQuestion, currentIndex);
    setAnswers((prev) => {
      const next = [...prev];
      next[slot] = optIndex;
      return next;
    });
  };

  const formatSeconds = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  // Post-Submission Result View
  if (finalResult) {
    const passed = finalResult.percentage >= test.passingPercentage;
    const isCheated = finalResult.submissionReason === 'anti_cheat_auto_submit';

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="flex items-start gap-3">
            {isCheated ? (
              <ShieldAlert className="w-7 h-7 text-red-600 shrink-0 mt-0.5" />
            ) : passed ? (
              <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-7 h-7 text-red-600 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-xs font-medium text-slate-500">
                {test.testCode} · {test.subject}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900 mt-0.5">
                {isCheated
                  ? 'Exam Auto-Submitted (Anti-Cheat Policy)'
                  : 'Examination Submitted'}
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                {isCheated
                  ? 'A second screen/window switch was detected. Your responses up to that point have been locked and recorded.'
                  : finalResult.submissionReason === 'time_expired'
                    ? 'The final question timer expired and your responses have been recorded.'
                    : 'Your responses have been recorded successfully.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-4 border-y border-slate-200">
            <div>
              <p className="text-xs text-slate-500">Score</p>
              <p className="font-mono-tabular text-xl font-bold text-slate-900">
                {finalResult.score}/{finalResult.totalQuestions}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Percentage</p>
              <p className="font-mono-tabular text-xl font-bold text-blue-700">
                {finalResult.percentage}%
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Result</p>
              <p
                className={`text-sm font-bold mt-1 ${
                  passed ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {passed ? 'PASSED' : 'FAILED'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Warnings</p>
              <p className="font-mono-tabular text-xl font-bold text-slate-900">
                {finalResult.warningsCount}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>
              Correct: <strong className="text-emerald-700">{finalResult.correctCount}</strong> ·
              Wrong: <strong className="text-red-700">{finalResult.wrongCount}</strong> ·
              Skipped: <strong>{finalResult.unansweredCount}</strong>
            </span>
            <span className="font-mono-tabular">Roll No: {finalResult.studentRollNo}</span>
          </div>

          <button
            type="button"
            onClick={() => onExitExam(finalResult)}
            className="w-full px-5 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            Return to Student Dashboard
          </button>
        </div>
      </div>
    );
  }

  const timeRatio = Math.max(0, Math.min(100, (secondsLeft / test.perQuestionSeconds) * 100));
  const timerUrgent = secondsLeft <= 300;

  return (
    <div
      className="min-h-screen bg-slate-50 select-none flex flex-col"
      onContextMenu={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      {/* Exam Header */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-4">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="w-9 h-10 overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/Logos-removebg-preview_7bf6cac8.png"
                alt="NIMS Logo"
                className="w-9 h-auto max-w-none -translate-y-[4%]"
              />
            </span>
            <div>
              <p className="text-xs text-slate-500 font-mono-tabular">
                NIMS Exam Portal · {test.testCode} · {test.subject} · Roll No{' '}
                {initialSubmission.studentRollNo}
              </p>
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900">
                {test.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-[11px] text-slate-500">Anti-Cheat Monitor</p>
              <p
                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                  warningsCount === 0 ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {warningsCount === 0 ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Warnings: 0 / 1
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Final Warning (1 / 1)
                  </>
                )}
              </p>
            </div>

            <div className="text-right">
              <p className="text-[11px] text-slate-500">
                {secondsLeft <= 300 ? '⚠️ Time Running Low (< 5m)' : 'Question Timer'}
              </p>
              <p
                className={`inline-flex items-center gap-1.5 font-mono-tabular text-lg font-bold ${
                  timerUrgent ? 'text-red-600 animate-pulse' : 'text-slate-900'
                }`}
              >
                <Clock className="w-4 h-4" />
                {formatSeconds(secondsLeft)}
              </p>
            </div>
          </div>
        </div>
      </header>

      {/* Per-Question Countdown Bar */}
      <div className="w-full h-1.5 bg-slate-200">
        <div
          className={`h-full transition-all duration-1000 linear ${
            timerUrgent ? 'bg-red-600 animate-pulse' : 'bg-blue-700'
          }`}
          style={{ width: `${timeRatio}%` }}
        />
      </div>

      {/* Main Question Stage */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="max-w-3xl w-full bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-100 pb-4">
            <span className="font-mono-tabular font-semibold text-slate-900">
              Question {currentIndex + 1} of {questions.length}
            </span>
            <span>Auto-advances when timer reaches 00:00</span>
          </div>

          <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-900 leading-relaxed">
            {currentQuestion?.questionText}
          </h2>

          <div className="space-y-3">
            {currentQuestion?.options.map((opt, idx) => {
              const letter = ['A', 'B', 'C', 'D'][idx];
              const isSelected = selectedOption === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSelectOption(idx)}
                  className={`w-full text-left px-4 py-3.5 rounded-lg border transition-colors flex items-start gap-3 cursor-pointer ${
                    isSelected
                      ? 'border-blue-700 bg-blue-50 text-slate-900'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <span
                    className={`font-mono-tabular text-xs font-bold w-6 h-6 rounded flex items-center justify-center shrink-0 mt-0.5 ${
                      isSelected
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {letter}
                  </span>
                  <span className="text-sm leading-relaxed">{opt}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              {selectedOption >= 0
                ? `Selected Option ${['A', 'B', 'C', 'D'][selectedOption]}`
                : 'No option selected yet'}
            </span>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleAdvanceQuestion(false)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {currentIndex + 1 < questions.length ? (
                <>
                  Save & Next Question
                  <ArrowRight className="w-4 h-4" />
                </>
              ) : (
                <>
                  {submitting ? 'Submitting...' : 'Finish & Submit Exam'}
                </>
              )}
            </button>
          </div>
        </div>
      </main>

      {/* First Anti-Cheat Warning Modal */}
      {showWarningModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white border border-amber-300 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="font-display text-lg font-bold text-slate-900">
                First & Final Anti-Cheat Warning
              </h3>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">
              Screen or tab switching was detected (Warning 1 of 1). Stay inside the examination
              window. If you switch tabs, minimize, or leave the screen a second time, your exam will
              be <strong>immediately auto-submitted</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowWarningModal(false)}
              className="w-full px-4 py-2.5 text-sm font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
            >
              I Understand — Resume Exam
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

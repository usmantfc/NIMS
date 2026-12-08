import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  KeyRound,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteTeacherTest,
  extractPdfMcqsWithAI,
  fetchTeacherTestQuestions,
  fetchTeacherTests,
  generateMcqsWithAI,
  generateShortId,
  parseBulkMcqsWithAI,
  parseBulkMcqTextLocally,
  saveTeacherTest,
  TeacherAuthError,
  teacherLogin,
  togglePublishTeacherTest,
} from '../services/api';
import { DraftQuestion, TeacherSessionUser, TestRecord } from '../types';
import { TeacherAnalytics } from './TeacherAnalytics';

type TeacherTab = 'tests' | 'builder' | 'analytics';
type UploadMode = 'manual' | 'ai' | 'bulk' | 'pdf';

export const TeacherPortal: React.FC = () => {
  // Teacher credential login state (token kept strictly in React memory)
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [activeTeacher, setActiveTeacher] = useState<TeacherSessionUser | null>(null);
  const [teacherToken, setTeacherToken] = useState<string | null>(null);
  const [portalError, setPortalError] = useState('');

  // Dashboard navigation
  const [activeTab, setActiveTab] = useState<TeacherTab>('tests');
  const [tests, setTests] = useState<TestRecord[]>([]);
  const [testPasscodes, setTestPasscodes] = useState<Record<string, string>>({});
  const [loadingTests, setLoadingTests] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Test Builder state
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [testCode, setTestCode] = useState(
    `TST-${Math.floor(1000 + Math.random() * 9000)}`,
  );
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [targetClass, setTargetClass] = useState('');
  const [targetSection, setTargetSection] = useState('All');
  const [totalDurationMinutes, setTotalDurationMinutes] = useState<number>(15);
  const [passingPercentage, setPassingPercentage] = useState<number>(50);
  const [testPassword, setTestPassword] = useState('');
  const [showTestPwd, setShowTestPwd] = useState(false);
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [savingTest, setSavingTest] = useState(false);
  const [builderError, setBuilderError] = useState('');
  const [builderSuccess, setBuilderSuccess] = useState('');

  // Upload Mode Tabs
  const [uploadMode, setUploadMode] = useState<UploadMode>('manual');

  // Mode 1: One-by-One state
  const [qText, setQText] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctIdx, setCorrectIdx] = useState<number>(0);
  const [explanation, setExplanation] = useState('');

  // Mode 2: AI Generator state
  const [aiTopic, setAiTopic] = useState('');
  const [aiDifficulty, setAiDifficulty] = useState('College Standard');
  const [aiCount, setAiCount] = useState<number>(5);
  const [aiInstructions, setAiInstructions] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiPreview, setAiPreview] = useState<DraftQuestion[]>([]);
  const [aiError, setAiError] = useState('');

  // Mode 3: Bulk Copy-Paste state
  const [bulkText, setBulkText] = useState('');
  const [bulkPreview, setBulkPreview] = useState<DraftQuestion[]>([]);
  const [bulkParsing, setBulkParsing] = useState(false);
  const [bulkError, setBulkError] = useState('');

  // Mode 4: PDF Upload state
  const [pdfFileName, setPdfFileName] = useState('');
  const [pdfBase64, setPdfBase64] = useState('');
  const [pdfMode, setPdfMode] = useState<'extract' | 'generate'>('extract');
  const [pdfCount, setPdfCount] = useState<number>(10);
  const [pdfInstructions, setPdfInstructions] = useState('');
  const [pdfProcessing, setPdfProcessing] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<DraftQuestion[]>([]);
  const [pdfError, setPdfError] = useState('');

  // Inline edit modal for a question in the draft bank
  const [editingQuestion, setEditingQuestion] = useState<DraftQuestion | null>(null);

  const handleSessionExpired = useCallback((message: string) => {
    setActiveTeacher(null);
    setTeacherToken(null);
    setTests([]);
    setTestPasscodes({});
    setLoginError(message);
  }, []);

  const loadTeacherTests = useCallback(
    async (token: string) => {
      setLoadingTests(true);
      setPortalError('');
      try {
        const data = await fetchTeacherTests(token);
        setTests(data.tests);
        setTestPasscodes(data.passcodes);
      } catch (err) {
        if (err instanceof TeacherAuthError) {
          handleSessionExpired(err.message);
        } else {
          setPortalError(err instanceof Error ? err.message : 'Failed to load tests.');
        }
      } finally {
        setLoadingTests(false);
      }
    },
    [handleSessionExpired],
  );

  useEffect(() => {
    if (activeTeacher && teacherToken) {
      loadTeacherTests(teacherToken);
    }
  }, [activeTeacher, teacherToken, loadTeacherTests]);

  const handleTeacherLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const cleanUsername = identifier.trim().toLowerCase();
    if (!cleanUsername || !loginPassword) {
      setLoginError('Enter both your Username and Password.');
      return;
    }

    setLoginLoading(true);
    try {
      const { teacher, token } = await teacherLogin(cleanUsername, loginPassword);
      setActiveTeacher(teacher);
      setTeacherToken(token);
      setLoginPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoginLoading(false);
    }
  };

  // Equal per-question time calculation
  const perQuestionSeconds = useMemo(() => {
    const qLen = questions.length;
    if (qLen <= 0 || totalDurationMinutes <= 0) return 0;
    return Math.max(5, Math.floor((totalDurationMinutes * 60) / qLen));
  }, [questions.length, totalDurationMinutes]);

  const resetBuilder = () => {
    setEditingTestId(null);
    setTestCode(`TST-${Math.floor(1000 + Math.random() * 9000)}`);
    setTitle('');
    setSubject('');
    setTargetClass('');
    setTargetSection('All');
    setTotalDurationMinutes(15);
    setPassingPercentage(50);
    setTestPassword('');
    setQuestions([]);
    setBuilderError('');
    setBuilderSuccess('');
  };

  const handleLoadTestForEdit = async (test: TestRecord) => {
    if (!teacherToken) return;
    setBuilderError('');
    setBuilderSuccess('');
    setPortalError('');

    try {
      const qs = await fetchTeacherTestQuestions(teacherToken, test.id);
      setEditingTestId(test.id);
      setTestCode(test.testCode);
      setTitle(test.title);
      setSubject(test.subject);
      setTargetClass(test.targetClass);
      setTargetSection(test.targetSection);
      setTotalDurationMinutes(test.totalDurationMinutes);
      setPassingPercentage(test.passingPercentage);
      setTestPassword(testPasscodes[test.id] || '');

      const loadedQs: DraftQuestion[] = qs.map((q) => ({
        id: q.id,
        questionText: q.questionText,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        sourceType: q.sourceType,
      }));
      setQuestions(loadedQs);
      setActiveTab('builder');
    } catch (err) {
      if (err instanceof TeacherAuthError) {
        handleSessionExpired(err.message);
      } else {
        setPortalError(err instanceof Error ? err.message : 'Failed to load test details.');
      }
    }
  };

  // Mode 1: Add Manual Question
  const handleAddManualQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !qText.trim() ||
      !optA.trim() ||
      !optB.trim() ||
      !optC.trim() ||
      !optD.trim()
    ) {
      return;
    }
    const newQ: DraftQuestion = {
      id: generateShortId('q'),
      questionText: qText.trim(),
      options: [optA.trim(), optB.trim(), optC.trim(), optD.trim()],
      correctIndex: correctIdx,
      explanation: explanation.trim(),
      sourceType: 'manual',
    };
    setQuestions((prev) => [...prev, newQ]);
    setQText('');
    setOptA('');
    setOptB('');
    setOptC('');
    setOptD('');
    setCorrectIdx(0);
    setExplanation('');
  };

  // Mode 2: Generate with AI
  const handleGenerateAiMcqs = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiError('');
    setAiGenerating(true);
    try {
      const generated = await generateMcqsWithAI({
        topic: aiTopic,
        subject: subject || 'College Course',
        difficulty: aiDifficulty,
        count: aiCount,
        instructions: aiInstructions,
      });
      setAiPreview(generated);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI generation failed.');
    } finally {
      setAiGenerating(false);
    }
  };

  // Mode 3: Bulk Copy-Paste
  const handleLocalBulkParse = () => {
    setBulkError('');
    const parsed = parseBulkMcqTextLocally(bulkText);
    if (parsed.length === 0) {
      setBulkError(
        'Standard numbered format not matched. Try clicking "Smart AI Parse" to extract MCQs from unstructured text.',
      );
      return;
    }
    setBulkPreview(parsed);
  };

  const handleAiBulkParse = async () => {
    setBulkError('');
    setBulkParsing(true);
    try {
      const parsed = await parseBulkMcqsWithAI(bulkText);
      setBulkPreview(parsed);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Smart AI parse failed.');
    } finally {
      setBulkParsing(false);
    }
  };

  // Mode 4: PDF Upload
  const handlePdfFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPdfError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setPdfError('Please select a valid PDF file (.pdf).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setPdfError('PDF size exceeds 15 MB limit.');
      return;
    }
    setPdfFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setPdfBase64(base64);
    };
    reader.readAsDataURL(file);
  };

  const handleProcessPdf = async () => {
    if (!pdfBase64) {
      setPdfError('Please upload a PDF file first.');
      return;
    }
    setPdfError('');
    setPdfProcessing(true);
    try {
      const extracted = await extractPdfMcqsWithAI({
        pdfBase64,
        mode: pdfMode,
        count: pdfCount,
        instructions: pdfInstructions,
      });
      setPdfPreview(extracted);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'PDF processing failed.');
    } finally {
      setPdfProcessing(false);
    }
  };

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    const copy = [...questions];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setQuestions(copy);
  };

  const removeQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const handleSaveTest = async (publish: boolean) => {
    if (!activeTeacher || !teacherToken) return;
    setBuilderError('');
    setBuilderSuccess('');

    if (title.trim().length < 2) {
      setBuilderError('Test title must be at least 2 characters.');
      return;
    }
    if (subject.trim().length < 2) {
      setBuilderError('Subject must be at least 2 characters.');
      return;
    }
    if (!targetClass.trim()) {
      setBuilderError('Target class is required (e.g. BSCS-2, FSC-II).');
      return;
    }
    if (testCode.trim().length < 3) {
      setBuilderError('Test code must be at least 3 characters.');
      return;
    }
    if (testPassword.trim().length < 3) {
      setBuilderError('Please set a Test Password (at least 3 characters) for students.');
      return;
    }
    if (questions.length === 0) {
      setBuilderError('Add at least 1 MCQ question before saving the test.');
      return;
    }

    setSavingTest(true);
    try {
      const { testId } = await saveTeacherTest(teacherToken, {
        editingTestId,
        testCode: testCode.trim().toUpperCase(),
        title: title.trim(),
        subject: subject.trim(),
        targetClass: targetClass.trim(),
        targetSection: targetSection.trim() || 'All',
        totalDurationMinutes: Number(totalDurationMinutes),
        passingPercentage: Number(passingPercentage),
        testPassword: testPassword.trim(),
        isPublished: publish,
        questions,
        teacherId: activeTeacher.id,
        teacherUsername: activeTeacher.username,
        teacherName: activeTeacher.name,
      });

      await loadTeacherTests(teacherToken);
      setBuilderSuccess(
        publish
          ? `Test "${title.trim()}" published! Share Code ${testCode.trim().toUpperCase()} & Password with your class.`
          : `Test "${title.trim()}" saved as draft.`,
      );
      setEditingTestId(testId);
    } catch (err) {
      if (err instanceof TeacherAuthError) {
        handleSessionExpired(err.message);
      } else {
        setBuilderError(err instanceof Error ? err.message : 'Failed to save test.');
      }
    } finally {
      setSavingTest(false);
    }
  };

  const handleTogglePublish = async (test: TestRecord) => {
    if (!activeTeacher || !teacherToken) return;
    setPortalError('');
    try {
      await togglePublishTeacherTest(teacherToken, test.id);
      await loadTeacherTests(teacherToken);
    } catch (err) {
      if (err instanceof TeacherAuthError) {
        handleSessionExpired(err.message);
      } else {
        setPortalError(err instanceof Error ? err.message : 'Failed to update publish status.');
      }
    }
  };

  const handleDeleteTest = async (test: TestRecord) => {
    if (!activeTeacher || !teacherToken) return;
    setPortalError('');
    try {
      await deleteTeacherTest(teacherToken, test.id);
      await loadTeacherTests(teacherToken);
    } catch (err) {
      if (err instanceof TeacherAuthError) {
        handleSessionExpired(err.message);
      } else {
        setPortalError(err instanceof Error ? err.message : 'Failed to delete test.');
      }
    }
  };

  const copyCredentials = (test: TestRecord) => {
    const pwd = testPasscodes[test.id] || '(set in editor)';
    navigator.clipboard?.writeText(
      `Test: ${test.title}\nCode: ${test.testCode}\nPassword: ${pwd}`,
    );
    setCopiedId(test.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Teacher Credentials Login (Username & Password only — works on any PC without Google prompt)
  if (!activeTeacher || !teacherToken) {
    return (
      <div className="max-w-lg mx-auto px-6 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 mb-4">
            <span className="w-10 h-11 overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/Logos-removebg-preview_7bf6cac8.png"
                alt="NIMS Exam Portal Logo"
                className="w-10 h-auto max-w-none -translate-y-[4%]"
              />
            </span>
            <div>
              <p className="text-xs font-semibold text-blue-700">
                NIMS Exam Portal · Faculty Workspace
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                Teacher Portal Sign In
              </h1>
            </div>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed mb-6">
            Sign in from any device using the Username and Password assigned by the college administrator.
          </p>

          <form onSubmit={handleTeacherLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Username
              </label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. ayesha.cs"
                className="w-full px-3 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  type={showLoginPwd ? 'text' : 'password'}
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full pl-3 pr-10 py-2.5 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPwd((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showLoginPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {loginLoading ? 'Verifying Credentials...' : 'Enter Teacher Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Sidebar Navigation */}
        <aside className="no-print lg:col-span-3 bg-white border border-slate-200 rounded-xl p-5 space-y-6">
          <div className="border-b border-slate-100 pb-4">
            <p className="text-xs font-mono-tabular text-blue-700 font-semibold">
              @{activeTeacher.username}
            </p>
            <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
              {activeTeacher.name}
            </h2>
            <p className="text-xs text-slate-500">{activeTeacher.department}</p>
          </div>

          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveTab('tests')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'tests'
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              My Tests ({tests.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (!editingTestId && questions.length === 0) resetBuilder();
                setActiveTab('builder');
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'builder'
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              Create Test & MCQs
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'analytics'
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              Results & Reports
            </button>
          </nav>

          <div className="pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setActiveTeacher(null);
                setTeacherToken(null);
                setTests([]);
                setTestPasscodes({});
                resetBuilder();
              }}
              className="w-full px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Switch Teacher Account
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="lg:col-span-9 space-y-6">
          {portalError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-4 py-3">
              {portalError}
            </div>
          )}
          {/* TAB 1: MY TESTS */}
          {activeTab === 'tests' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-6">
                <div>
                  <h1 className="font-display text-xl font-bold text-slate-900">
                    Examination Library
                  </h1>
                  <p className="text-xs text-slate-500 mt-1">
                    Manage your tests, share test codes & passwords with students, or publish drafts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    resetBuilder();
                    setActiveTab('builder');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  New MCQ Test
                </button>
              </div>

              {loadingTests ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                  Loading tests...
                </div>
              ) : tests.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-base font-semibold text-slate-900 mb-1">
                    No tests created yet
                  </p>
                  <p className="text-xs text-slate-500 mb-5">
                    Create your first MCQ exam using AI generation, bulk paste, PDF extraction, or manual entry.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      resetBuilder();
                      setActiveTab('builder');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Create First Test
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {tests.map((t) => (
                    <div
                      key={t.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-2">
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            {t.testCode}
                          </span>
                          <span
                            className={`font-medium ${
                              t.isPublished ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {t.isPublished ? 'Published' : 'Draft'}
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          {t.title}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                          {t.subject} · Class {t.targetClass} (Sec {t.targetSection})
                        </p>
                        <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-100 text-xs">
                          <div>
                            <p className="text-slate-400">Questions</p>
                            <p className="font-mono-tabular font-semibold text-slate-900">
                              {t.questionCount}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-400">Total Time</p>
                            <p className="font-mono-tabular font-semibold text-slate-900">
                              {t.totalDurationMinutes} min
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-400">Per Question</p>
                            <p className="font-mono-tabular font-semibold text-blue-700">
                              {t.perQuestionSeconds}s / Q
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                          <span className="text-slate-500">
                            Password:{' '}
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              {testPasscodes[t.id] || '••••••'}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => copyCredentials(t)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium cursor-pointer"
                          >
                            {copiedId === t.id ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy Details
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadTestForEdit(t)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTogglePublish(t)}
                            className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                          >
                            {t.isPublished ? 'Unpublish' : 'Publish'}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteTest(t)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                          title="Delete Test"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: TEST BUILDER & 4-MODE MCQ UPLOADER */}
          {activeTab === 'builder' && (
            <div className="space-y-6">
              {/* Test Configuration Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h1 className="font-display text-xl font-bold text-slate-900">
                      {editingTestId ? 'Edit MCQ Assessment' : 'Create New MCQ Assessment'}
                    </h1>
                    <p className="text-xs text-slate-500">
                      Configure target class, test password, and total duration (auto-divided equally across all questions). Questions are automatically randomized for every student.
                    </p>
                  </div>
                  {editingTestId && (
                    <button
                      type="button"
                      onClick={resetBuilder}
                      className="text-xs font-medium text-blue-700 hover:underline self-start cursor-pointer"
                    >
                      + Start Fresh Test
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Test Title
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Midterm Assessment — Operating Systems"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Test Code
                    </label>
                    <input
                      type="text"
                      value={testCode}
                      onChange={(e) => setTestCode(e.target.value.toUpperCase())}
                      placeholder="CS-204"
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="e.g. Computer Science"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target Class
                    </label>
                    <input
                      type="text"
                      value={targetClass}
                      onChange={(e) => setTargetClass(e.target.value)}
                      placeholder="e.g. BSCS-2 or 12th"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target Section
                    </label>
                    <input
                      type="text"
                      value={targetSection}
                      onChange={(e) => setTargetSection(e.target.value)}
                      placeholder="All, A, B..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Total Duration (Minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={totalDurationMinutes}
                      onChange={(e) => setTotalDurationMinutes(Math.max(1, Number(e.target.value)))}
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Passing Percentage (%)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={passingPercentage}
                      onChange={(e) =>
                        setPassingPercentage(Math.min(100, Math.max(1, Number(e.target.value))))
                      }
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Student Test Password
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        name="builder_test_passcode"
                        autoComplete="off"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        value={testPassword}
                        onChange={(e) => setTestPassword(e.target.value)}
                        placeholder="Required to unlock"
                        className={`w-full pl-3 pr-9 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                          showTestPwd ? '' : 'masked-pin'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowTestPwd((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showTestPwd ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Equal Per-Question Timing Strip */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="text-slate-600">
                    Equal Time Division:{' '}
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {totalDurationMinutes} min ({totalDurationMinutes * 60}s) ÷{' '}
                      {questions.length} MCQs
                    </span>
                  </div>
                  <div className="font-mono-tabular font-bold text-blue-700">
                    {questions.length > 0
                      ? `${perQuestionSeconds} seconds per question (auto-next enabled)`
                      : 'Add MCQs below to calculate per-question time'}
                  </div>
                </div>
              </div>

              {/* 4-Mode Question Uploader */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 pt-5 pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Upload MCQ Questions
                    </h2>
                    <p className="text-xs text-slate-500">
                      Choose any method to populate your test bank
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'manual', label: 'One-by-One', icon: Layers },
                        { id: 'ai', label: 'AI Generate', icon: Sparkles },
                        { id: 'bulk', label: 'Bulk Paste', icon: ClipboardPaste },
                        { id: 'pdf', label: 'PDF Upload', icon: FileUp },
                      ] as const
                    ).map((m) => {
                      const Icon = m.icon;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setUploadMode(m.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            uploadMode === m.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-6">
                  {/* MODE 1: ONE BY ONE */}
                  {uploadMode === 'manual' && (
                    <form onSubmit={handleAddManualQuestion} className="space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Question Text
                        </label>
                        <textarea
                          rows={2}
                          required
                          value={qText}
                          onChange={(e) => setQText(e.target.value)}
                          placeholder="Enter the MCQ question stem..."
                          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {[
                          { label: 'Option A', val: optA, set: setOptA, idx: 0 },
                          { label: 'Option B', val: optB, set: setOptB, idx: 1 },
                          { label: 'Option C', val: optC, set: setOptC, idx: 2 },
                          { label: 'Option D', val: optD, set: setOptD, idx: 3 },
                        ].map((o) => (
                          <div key={o.idx}>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-xs font-medium text-slate-700">
                                {o.label}
                              </label>
                              <label className="inline-flex items-center gap-1 text-xs text-slate-600 cursor-pointer">
                                <input
                                  type="radio"
                                  name="manualCorrect"
                                  checked={correctIdx === o.idx}
                                  onChange={() => setCorrectIdx(o.idx)}
                                  className="accent-blue-700"
                                />
                                Correct
                              </label>
                            </div>
                            <input
                              type="text"
                              required
                              value={o.val}
                              onChange={(e) => o.set(e.target.value)}
                              placeholder={`Enter ${o.label}`}
                              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                        ))}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Explanation (Optional)
                        </label>
                        <input
                          type="text"
                          value={explanation}
                          onChange={(e) => setExplanation(e.target.value)}
                          placeholder="Brief rationale shown in analytics or review"
                          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      <button
                        type="submit"
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Question to Test Bank
                      </button>
                    </form>
                  )}

                  {/* MODE 2: AI GENERATOR */}
                  {uploadMode === 'ai' && (
                    <div className="space-y-5">
                      <form onSubmit={handleGenerateAiMcqs} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          <div className="sm:col-span-1">
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Topic / Chapter
                            </label>
                            <input
                              type="text"
                              required
                              value={aiTopic}
                              onChange={(e) => setAiTopic(e.target.value)}
                              placeholder="e.g. Binary Search Trees & AVL"
                              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Difficulty Level
                            </label>
                            <select
                              value={aiDifficulty}
                              onChange={(e) => setAiDifficulty(e.target.value)}
                              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                            >
                              <option value="Easy">Easy / Introductory</option>
                              <option value="College Standard">College Standard</option>
                              <option value="Hard">Hard / Conceptual</option>
                              <option value="Competitive Exam">Competitive / University Final</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Number of MCQs (1–25)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={25}
                              value={aiCount}
                              onChange={(e) =>
                                setAiCount(Math.min(25, Math.max(1, Number(e.target.value))))
                              }
                              className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Additional Instructions (Optional)
                          </label>
                          <input
                            type="text"
                            value={aiInstructions}
                            onChange={(e) => setAiInstructions(e.target.value)}
                            placeholder="e.g. Focus on time complexity and practical code tracing"
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>

                        {aiError && (
                          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                            {aiError}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={aiGenerating}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {aiGenerating ? 'Generating MCQs...' : 'Generate MCQs with AI'}
                        </button>
                      </form>

                      {aiPreview.length > 0 && (
                        <div className="border-t border-slate-200 pt-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-900">
                              Generated {aiPreview.length} MCQs — Preview
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setQuestions((prev) => [...prev, ...aiPreview]);
                                setAiPreview([]);
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add All {aiPreview.length} to Test
                            </button>
                          </div>
                          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                            {aiPreview.map((q, i) => (
                              <div
                                key={q.id}
                                className="p-3 border border-slate-200 rounded-lg text-xs space-y-1 bg-slate-50/50"
                              >
                                <p className="font-medium text-slate-900">
                                  {i + 1}. {q.questionText}
                                </p>
                                <p className="text-slate-600">
                                  Correct: {['A', 'B', 'C', 'D'][q.correctIndex]}) {q.options[q.correctIndex]}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* MODE 3: BULK COPY-PASTE */}
                  {uploadMode === 'bulk' && (
                    <div className="space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Paste Multiple MCQs in Bulk
                        </label>
                        <textarea
                          rows={7}
                          value={bulkText}
                          onChange={(e) => setBulkText(e.target.value)}
                          placeholder={`1. Which data structure uses FIFO order?\nA) Stack\nB) Queue\nC) Tree\nD) Graph\nAnswer: B\n\n2. What is the time complexity of binary search?\nA) O(n)\nB) O(n^2)\nC) O(log n)\nD) O(1)\nAnswer: C`}
                          className="w-full px-3 py-2.5 text-xs font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      {bulkError && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {bulkError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={handleLocalBulkParse}
                          disabled={!bulkText.trim()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          Parse Formatted Text
                        </button>
                        <button
                          type="button"
                          onClick={handleAiBulkParse}
                          disabled={!bulkText.trim() || bulkParsing}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {bulkParsing ? 'Parsing with AI...' : 'Smart AI Parse (Any Format)'}
                        </button>
                      </div>

                      {bulkPreview.length > 0 && (
                        <div className="border-t border-slate-200 pt-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-900">
                              Parsed {bulkPreview.length} MCQs
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setQuestions((prev) => [...prev, ...bulkPreview]);
                                setBulkPreview([]);
                                setBulkText('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add All {bulkPreview.length} to Test
                            </button>
                          </div>
                          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {bulkPreview.map((q, i) => (
                              <div
                                key={q.id}
                                className="p-3 border border-slate-200 rounded-lg text-xs bg-slate-50/50"
                              >
                                <p className="font-medium text-slate-900">
                                  {i + 1}. {q.questionText}
                                </p>
                                <p className="text-slate-600 mt-0.5">
                                  Answer: {['A', 'B', 'C', 'D'][q.correctIndex]}) {q.options[q.correctIndex]}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* MODE 4: PDF UPLOAD */}
                  {uploadMode === 'pdf' && (
                    <div className="space-y-4">
                      <div className="border-2 border-dashed border-slate-200 rounded-xl p-6 text-center">
                        <FileText className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                        <p className="text-sm font-medium text-slate-900 mb-1">
                          {pdfFileName ? pdfFileName : 'Upload Question Paper or Study Notes PDF'}
                        </p>
                        <p className="text-xs text-slate-500 mb-4">
                          Maximum size 15 MB · Extracts existing MCQs or creates new MCQs from notes
                        </p>
                        <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          Choose PDF File
                          <input
                            type="file"
                            accept="application/pdf,.pdf"
                            onChange={handlePdfFileChange}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            PDF Processing Mode
                          </label>
                          <select
                            value={pdfMode}
                            onChange={(e) =>
                              setPdfMode(e.target.value as 'extract' | 'generate')
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                          >
                            <option value="extract">Extract Existing MCQs from PDF</option>
                            <option value="generate">Generate MCQs from PDF Notes</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Max Questions (1–30)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={pdfCount}
                            onChange={(e) =>
                              setPdfCount(Math.min(30, Math.max(1, Number(e.target.value))))
                            }
                            className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Focus Note (Optional)
                          </label>
                          <input
                            type="text"
                            value={pdfInstructions}
                            onChange={(e) => setPdfInstructions(e.target.value)}
                            placeholder="e.g. Chapter 3 only"
                            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>

                      {pdfError && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {pdfError}
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={handleProcessPdf}
                        disabled={!pdfBase64 || pdfProcessing}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {pdfProcessing ? 'Reading PDF & Extracting MCQs...' : 'Process PDF'}
                      </button>

                      {pdfPreview.length > 0 && (
                        <div className="border-t border-slate-200 pt-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-900">
                              Extracted {pdfPreview.length} MCQs from PDF
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setQuestions((prev) => [...prev, ...pdfPreview]);
                                setPdfPreview([]);
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add All {pdfPreview.length} to Test
                            </button>
                          </div>
                          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {pdfPreview.map((q, i) => (
                              <div
                                key={q.id}
                                className="p-3 border border-slate-200 rounded-lg text-xs bg-slate-50/50"
                              >
                                <p className="font-medium text-slate-900">
                                  {i + 1}. {q.questionText}
                                </p>
                                <p className="text-slate-600 mt-0.5">
                                  Answer: {['A', 'B', 'C', 'D'][q.correctIndex]}) {q.options[q.correctIndex]}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Current Question Bank & Publish Footer */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Test Question Bank ({questions.length} MCQs)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Review, edit, or reorder questions before publishing to students.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={savingTest}
                      onClick={() => handleSaveTest(false)}
                      className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      Save as Draft
                    </button>
                    <button
                      type="button"
                      disabled={savingTest}
                      onClick={() => handleSaveTest(true)}
                      className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      {savingTest ? 'Saving Test...' : 'Publish Test Now'}
                    </button>
                  </div>
                </div>

                {builderError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {builderError}
                  </p>
                )}
                {builderSuccess && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    {builderSuccess}
                  </p>
                )}

                {questions.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                    No questions added yet. Use One-by-One, AI Generate, Bulk Paste, or PDF Upload above.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {questions.map((q, idx) => (
                      <div key={q.id} className="py-4 flex items-start justify-between gap-4">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              Q{idx + 1}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{q.sourceType}</span>
                          </div>
                          <p className="text-sm font-medium text-slate-900">{q.questionText}</p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs pt-1">
                            {q.options.map((opt, oIdx) => (
                              <div
                                key={oIdx}
                                className={`px-2.5 py-1.5 rounded border ${
                                  oIdx === q.correctIndex
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                                    : 'border-slate-200 text-slate-600'
                                }`}
                              >
                                <span className="font-mono-tabular font-semibold mr-1.5">
                                  {['A', 'B', 'C', 'D'][oIdx]}.
                                </span>
                                {opt}
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveQuestion(idx, -1)}
                            disabled={idx === 0}
                            className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveQuestion(idx, 1)}
                            disabled={idx === questions.length - 1}
                            className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingQuestion({ ...q })}
                            className="p-1.5 text-slate-500 hover:text-blue-700 cursor-pointer"
                            title="Edit Question"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeQuestion(q.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Remove Question"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: RESULTS ANALYSIS & REPORTS */}
          {activeTab === 'analytics' && (
            <TeacherAnalytics
              teacher={activeTeacher}
              token={teacherToken}
              tests={tests}
              onSessionExpired={handleSessionExpired}
            />
          )}
        </main>
      </div>

      {/* Inline Edit Question Modal */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Edit Question
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Question Text
                </label>
                <textarea
                  rows={2}
                  value={editingQuestion.questionText}
                  onChange={(e) =>
                    setEditingQuestion({ ...editingQuestion, questionText: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              {editingQuestion.options.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={editingQuestion.correctIndex === idx}
                    onChange={() =>
                      setEditingQuestion({ ...editingQuestion, correctIndex: idx })
                    }
                    className="accent-blue-700"
                  />
                  <span className="font-mono-tabular text-xs font-semibold w-4">
                    {['A', 'B', 'C', 'D'][idx]}
                  </span>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const nextOpts: [string, string, string, string] = [
                        ...editingQuestion.options,
                      ] as [string, string, string, string];
                      nextOpts[idx] = e.target.value;
                      setEditingQuestion({ ...editingQuestion, options: nextOpts });
                    }}
                    className="flex-1 px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              ))}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Explanation
                </label>
                <input
                  type="text"
                  value={editingQuestion.explanation}
                  onChange={(e) =>
                    setEditingQuestion({ ...editingQuestion, explanation: e.target.value })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuestions((prev) =>
                    prev.map((q) => (q.id === editingQuestion.id ? editingQuestion : q)),
                  );
                  setEditingQuestion(null);
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

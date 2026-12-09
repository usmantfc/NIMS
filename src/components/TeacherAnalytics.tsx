import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Printer,
  Search,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  fetchTeacherSubmissions,
  fetchTeacherTestQuestions,
  TeacherAuthError,
} from '../services/api';
import { QuestionRecord, SubmissionRecord, TeacherSessionUser, TestRecord } from '../types';

interface TeacherAnalyticsProps {
  teacher: TeacherSessionUser;
  token: string;
  tests: TestRecord[];
  onSessionExpired?: (message: string) => void;
}

export const TeacherAnalytics: React.FC<TeacherAnalyticsProps> = ({
  teacher,
  token,
  tests,
  onSessionExpired,
}) => {
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');

  const [selectedTestId, setSelectedTestId] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [reasonFilter, setReasonFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [analyticsView, setAnalyticsView] = useState<'analytics' | 'proctoring' | 'leaderboard'>('analytics');
  const [proctoringTypeFilter, setProctoringTypeFilter] = useState<string>('all');
  const [leaderboardSort, setLeaderboardSort] = useState<
    'percentage_desc' | 'score_desc' | 'integrity_desc' | 'name_asc'
  >('percentage_desc');



  // Question breakdown for selected test
  const [testQuestions, setTestQuestions] = useState<QuestionRecord[]>([]);
  const [inspectSubmission, setInspectSubmission] = useState<SubmissionRecord | null>(null);
  const [inspectQuestions, setInspectQuestions] = useState<QuestionRecord[]>([]);
  const [printMode, setPrintMode] = useState(false);



  useEffect(() => {
    let active = true;
    async function loadSubmissions() {
      if (!token) return;
      setLoading(true);
      setAnalyticsError('');
      try {
        const rows = await fetchTeacherSubmissions(token);
        if (!active) return;
        setSubmissions(rows.filter((s) => s.status === 'submitted' && s.teacherId === teacher.id));
      } catch (err) {
        if (!active) return;
        if (err instanceof TeacherAuthError) {
          onSessionExpired?.(err.message);
        } else {
          setAnalyticsError(err instanceof Error ? err.message : 'Failed to load analytics.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadSubmissions();
    return () => {
      active = false;
    };
  }, [teacher.id, token, onSessionExpired]);

  useEffect(() => {
    let active = true;
    async function loadQuestionsForTest() {
      if (selectedTestId === 'all' || !token) {
        setTestQuestions([]);
        return;
      }
      try {
        const qs = await fetchTeacherTestQuestions(token, selectedTestId);
        if (active) {
          setTestQuestions(qs);
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof TeacherAuthError) {
          onSessionExpired?.(err.message);
        } else {
          setAnalyticsError(err instanceof Error ? err.message : 'Failed to load test questions.');
        }
      }
    }
    loadQuestionsForTest();
    return () => {
      active = false;
    };
  }, [selectedTestId, token, onSessionExpired]);

  const uniqueClasses = useMemo(
    () => Array.from(new Set(submissions.map((s) => s.studentClass))).sort(),
    [submissions],
  );
  const uniqueSections = useMemo(
    () => Array.from(new Set(submissions.map((s) => s.studentSection))).sort(),
    [submissions],
  );

  const filteredSubmissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return submissions.filter((s) => {
      if (selectedTestId !== 'all' && s.testId !== selectedTestId) return false;
      if (classFilter !== 'all' && s.studentClass !== classFilter) return false;
      if (sectionFilter !== 'all' && s.studentSection !== sectionFilter) return false;
      if (reasonFilter !== 'all' && s.submissionReason !== reasonFilter) return false;
      if (q) {
        const hit =
          s.studentName.toLowerCase().includes(q) ||
          s.studentRollNo.toLowerCase().includes(q) ||
          s.studentEmail.toLowerCase().includes(q) ||
          s.testTitle.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [submissions, selectedTestId, classFilter, sectionFilter, reasonFilter, searchQuery]);

  const allProctoringLogs = useMemo(() => {
    const list: Array<{
      submissionId: string;
      studentName: string;
      studentRollNo: string;
      testTitle: string;
      subject: string;
      logId: string;
      type: string;
      details: string;
      timestamp: number;
    }> = [];
    for (const s of filteredSubmissions) {
      if (Array.isArray(s.proctoringLogs)) {
        for (const log of s.proctoringLogs) {
          if (proctoringTypeFilter !== 'all' && log.type !== proctoringTypeFilter) continue;
          list.push({
            submissionId: s.id,
            studentName: s.studentName,
            studentRollNo: s.studentRollNo,
            testTitle: s.testTitle,
            subject: s.subject,
            logId: log.id,
            type: log.type,
            details: log.details,
            timestamp: log.timestamp,
          });
        }
      }
    }
    list.sort((a, b) => b.timestamp - a.timestamp);
    return list;
  }, [filteredSubmissions, proctoringTypeFilter]);

  const rankedLeaderboard = useMemo(() => {
    const list = [...filteredSubmissions];
    list.sort((a, b) => {
      if (leaderboardSort === 'percentage_desc') {
        if (b.percentage !== a.percentage) return b.percentage - a.percentage;
        return a.warningsCount - b.warningsCount;
      }
      if (leaderboardSort === 'score_desc') {
        if (b.score !== a.score) return b.score - a.score;
        return b.percentage - a.percentage;
      }
      if (leaderboardSort === 'integrity_desc') {
        if (a.warningsCount !== b.warningsCount) return a.warningsCount - b.warningsCount;
        return b.percentage - a.percentage;
      }
      if (leaderboardSort === 'name_asc') {
        return a.studentName.localeCompare(b.studentName);
      }
      return 0;
    });
    return list;
  }, [filteredSubmissions, leaderboardSort]);

  const testMap = useMemo(() => {
    const map = new Map<string, TestRecord>();
    tests.forEach((t) => map.set(t.id, t));
    return map;
  }, [tests]);

  const metrics = useMemo(() => {
    const total = filteredSubmissions.length;
    if (total === 0) {
      return {
        total: 0,
        avgPct: 0,
        highestPct: 0,
        passCount: 0,
        passRate: 0,
        cheatFlagged: 0,
      };
    }
    let sumPct = 0;
    let highestPct = 0;
    let passCount = 0;
    let cheatFlagged = 0;

    for (const s of filteredSubmissions) {
      sumPct += s.percentage;
      if (s.percentage > highestPct) highestPct = s.percentage;
      const passingThreshold = testMap.get(s.testId)?.passingPercentage ?? 50;
      if (s.percentage >= passingThreshold) passCount++;
      if (s.warningsCount > 0 || s.submissionReason === 'anti_cheat_auto_submit') cheatFlagged++;
    }

    return {
      total,
      avgPct: Math.round((sumPct / total) * 10) / 10,
      highestPct: Math.round(highestPct * 10) / 10,
      passCount,
      passRate: Math.round((passCount / total) * 100),
      cheatFlagged,
    };
  }, [filteredSubmissions, testMap]);

  // 5-bracket score distribution
  const distribution = useMemo(() => {
    const buckets = [
      { label: '0–20%', min: 0, max: 20, count: 0 },
      { label: '21–40%', min: 20.01, max: 40, count: 0 },
      { label: '41–60%', min: 40.01, max: 60, count: 0 },
      { label: '61–80%', min: 60.01, max: 80, count: 0 },
      { label: '81–100%', min: 80.01, max: 100, count: 0 },
    ];
    for (const s of filteredSubmissions) {
      const p = s.percentage;
      const b = buckets.find((x) => p >= x.min && p <= x.max) || buckets[0];
      b.count++;
    }
    const maxCount = Math.max(1, ...buckets.map((b) => b.count));
    return buckets.map((b) => ({
      ...b,
      heightPct: Math.round((b.count / maxCount) * 100),
    }));
  }, [filteredSubmissions]);

  // Question accuracy breakdown when a single test is selected
  const questionStats = useMemo(() => {
    if (selectedTestId === 'all' || testQuestions.length === 0 || filteredSubmissions.length === 0) {
      return [];
    }
    return testQuestions.map((q, idx) => {
      let correct = 0;
      let attempted = 0;
      for (const s of filteredSubmissions) {
        const ans = s.answers[idx];
        if (typeof ans === 'number' && ans >= 0) {
          attempted++;
          if (ans === q.correctIndex) correct++;
        }
      }
      const accuracy = Math.round((correct / filteredSubmissions.length) * 100);
      return {
        index: idx + 1,
        questionText: q.questionText,
        correct,
        attempted,
        totalStudents: filteredSubmissions.length,
        accuracy,
      };
    });
  }, [selectedTestId, testQuestions, filteredSubmissions]);

  const formatTimestamp = (ts: unknown) => {
    const sec = (ts as { seconds?: number })?.seconds;
    if (!sec) return '—';
    return new Date(sec * 1000).toLocaleString();
  };

  const handleOpenInspect = async (sub: SubmissionRecord) => {
    setInspectSubmission(sub);
    if (sub.testId === selectedTestId && testQuestions.length > 0) {
      setInspectQuestions(testQuestions);
      return;
    }
    try {
      const qs = await fetchTeacherTestQuestions(token, sub.testId);
      setInspectQuestions(qs);
    } catch (err) {
      if (err instanceof TeacherAuthError) {
        onSessionExpired?.(err.message);
      } else {
        setAnalyticsError(err instanceof Error ? err.message : 'Failed to load response sheet.');
      }
    }
  };

  const handleExportCsv = () => {
    if (filteredSubmissions.length === 0) return;
    const headers = [
      'Roll No',
      'Student Name',
      'Gmail',
      'Class',
      'Section',
      'Test Title',
      'Subject',
      'Score',
      'Total Questions',
      'Percentage',
      'Correct',
      'Wrong',
      'Unanswered',
      'Warnings',
      'Submission Reason',
      'Result',
      'Submitted At',
    ];
    const escapeCell = (val: string | number) => {
      const s = String(val).replace(/"/g, '""');
      return `"${s}"`;
    };
    const rows = filteredSubmissions.map((s) => {
      const passThreshold = testMap.get(s.testId)?.passingPercentage ?? 50;
      const resultLabel = s.percentage >= passThreshold ? 'PASS' : 'FAIL';
      return [
        s.studentRollNo,
        s.studentName,
        s.studentEmail,
        s.studentClass,
        s.studentSection,
        s.testTitle,
        s.subject,
        s.score,
        s.totalQuestions,
        `${s.percentage}%`,
        s.correctCount,
        s.wrongCount,
        s.unansweredCount,
        s.warningsCount,
        s.submissionReason,
        resultLabel,
        formatTimestamp(s.submittedAt),
      ]
        .map(escapeCell)
        .join(',');
    });
    const csv = [headers.map(escapeCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `exam-results-${selectedTestId === 'all' ? 'all-tests' : selectedTestId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintReport = () => {
    setPrintMode(true);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  if (printMode) {
    const selectedTestTitle =
      selectedTestId === 'all'
        ? 'All Assessments'
        : testMap.get(selectedTestId)?.title || 'Assessment Report';

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="no-print flex items-center justify-between border-b border-slate-200 pb-4">
          <p className="text-xs text-slate-500">Official Print / Save as PDF Preview</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={() => setPrintMode(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Back to Analytics
            </button>
          </div>
        </div>

        <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-11 h-12 overflow-hidden flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/Logos-removebg-preview_7bf6cac8.png"
                alt="NIMS Logo"
                className="w-11 h-auto max-w-none -translate-y-[4%]"
              />
            </span>
            <div>
              <p className="text-xs font-semibold text-slate-500">NIMS EXAM PORTAL · OFFICIAL ASSESSMENT REPORT</p>
              <h2 className="font-display text-2xl font-bold text-slate-900 mt-1">
                {selectedTestTitle}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Faculty: {teacher.name} (@{teacher.username}) · Department: {teacher.department}
              </p>
            </div>
          </div>
          <div className="text-xs text-slate-600 font-mono-tabular">
            Generated: {new Date().toLocaleString()}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xs text-slate-500">Students Appeared</p>
            <p className="font-mono-tabular text-xl font-bold text-slate-900">{metrics.total}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Class Average</p>
            <p className="font-mono-tabular text-xl font-bold text-slate-900">{metrics.avgPct}%</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Pass Rate</p>
            <p className="font-mono-tabular text-xl font-bold text-slate-900">
              {metrics.passRate}% ({metrics.passCount}/{metrics.total})
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Anti-Cheat Flags</p>
            <p className="font-mono-tabular text-xl font-bold text-slate-900">
              {metrics.cheatFlagged}
            </p>
          </div>
        </div>

        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-300 text-slate-700">
              <th className="py-2 pr-3">Roll No</th>
              <th className="py-2 pr-3">Student Name</th>
              <th className="py-2 pr-3">Class / Sec</th>
              <th className="py-2 pr-3">Test</th>
              <th className="py-2 pr-3 text-right">Score</th>
              <th className="py-2 pr-3 text-right">Percent</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Integrity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredSubmissions.map((s) => {
              const passThreshold = testMap.get(s.testId)?.passingPercentage ?? 50;
              const passed = s.percentage >= passThreshold;
              return (
                <tr key={s.id}>
                  <td className="py-2 pr-3 font-mono-tabular">{s.studentRollNo}</td>
                  <td className="py-2 pr-3 font-medium text-slate-900">{s.studentName}</td>
                  <td className="py-2 pr-3">
                    {s.studentClass} · {s.studentSection}
                  </td>
                  <td className="py-2 pr-3">{s.testTitle}</td>
                  <td className="py-2 pr-3 text-right font-mono-tabular">
                    {s.score}/{s.totalQuestions}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono-tabular font-semibold">
                    {s.percentage}%
                  </td>
                  <td className="py-2 pr-3 font-semibold">{passed ? 'PASS' : 'FAIL'}</td>
                  <td className="py-2">
                    {s.submissionReason === 'anti_cheat_auto_submit'
                      ? `Auto-Submitted (${s.warningsCount} warnings)`
                      : s.warningsCount > 0
                        ? `${s.warningsCount} warning`
                        : 'Clean'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {analyticsError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-4 py-3">
          {analyticsError}
        </div>
      )}

      {/* View Switcher Tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAnalyticsView('analytics')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            analyticsView === 'analytics'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Results Analysis & Performance Charts
        </button>
        <button
          type="button"
          onClick={() => setAnalyticsView('proctoring')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
            analyticsView === 'proctoring'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          Real-Time Proctoring Log Monitor ({allProctoringLogs.length})
        </button>
        <button
          type="button"
          onClick={() => setAnalyticsView('leaderboard')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
            analyticsView === 'leaderboard'
              ? 'bg-blue-700 text-white shadow-sm'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Trophy className="w-3.5 h-3.5" />
          Gamified Leaderboard ({rankedLeaderboard.length})
        </button>
      </div>

      {analyticsView === 'proctoring' ? (
        <div className="space-y-6">
          {/* Proctoring Filter Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Real-Time Proctoring Log Monitor
              </h2>
              <p className="text-xs text-slate-500">
                Live stream of flagged student actions: tab switches, window blurs, resizing, and copy-paste attempts.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs font-medium text-slate-700 shrink-0">Filter Event Type:</label>
              <select
                value={proctoringTypeFilter}
                onChange={(e) => setProctoringTypeFilter(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">All Proctoring Events ({allProctoringLogs.length})</option>
                <option value="tab_switch">Tab Switches</option>
                <option value="window_blur">Window Blurs</option>
                <option value="window_resize">Window Resizes</option>
                <option value="copy_paste_attempt">Copy / Paste Attempts</option>
                <option value="keyboard_shortcut">Restricted Shortcuts</option>
              </select>
            </div>
          </div>

          {/* Proctoring Events Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Flagged Examination Integrity Events
              </h3>
              <span className="text-xs text-slate-500 font-mono-tabular">
                {allProctoringLogs.length} events recorded
              </span>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500">Loading proctoring logs...</div>
            ) : allProctoringLogs.length === 0 ? (
              <div className="p-12 text-center">
                <p className="text-sm font-medium text-slate-900 mb-1">No proctoring violations flagged</p>
                <p className="text-xs text-slate-500">
                  All student exam sessions are currently operating within compliance without tab switches or copy attempts.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Assessment</th>
                      <th className="py-3 px-4">Event Type</th>
                      <th className="py-3 px-4">Details</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {allProctoringLogs.map((log) => {
                      const badgeColor =
                        log.type === 'tab_switch' || log.type === 'window_blur'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : log.type === 'copy_paste_attempt' || log.type === 'keyboard_shortcut'
                            ? 'bg-red-100 text-red-800 border-red-300'
                            : 'bg-blue-100 text-blue-800 border-blue-300';
                      const typeLabel =
                        log.type === 'tab_switch'
                          ? 'Tab Switch'
                          : log.type === 'window_blur'
                            ? 'Window Blur'
                            : log.type === 'window_resize'
                              ? 'Window Resize'
                              : log.type === 'copy_paste_attempt'
                                ? 'Copy / Paste'
                                : 'Restricted Shortcut';

                      return (
                        <tr key={log.logId} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-mono-tabular text-slate-500">
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900">
                            <div>{log.studentName}</div>
                            <div className="text-slate-500 font-mono-tabular">{log.studentRollNo}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-700 font-medium">
                            {log.testTitle}
                          </td>
                          <td className="py-3 px-4">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${badgeColor}`}>
                              {typeLabel}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-600 font-mono-tabular">
                            {log.details}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const sub = submissions.find((s) => s.id === log.submissionId);
                                if (sub) handleOpenInspect(sub);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : analyticsView === 'leaderboard' ? (
        <div className="space-y-6">
          {/* Leaderboard Toolbar & Sorting */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                🏆 Gamified Student Leaderboard
              </h2>
              <p className="text-xs text-slate-500">
                Top student performers ranked across college assessments based on score accuracy and proctoring integrity.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="text-xs font-medium text-slate-700 shrink-0">Sort By:</label>
              <select
                value={leaderboardSort}
                onChange={(e) => setLeaderboardSort(e.target.value as any)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="percentage_desc">Highest Percentage %</option>
                <option value="score_desc">Highest Raw Score</option>
                <option value="integrity_desc">Flawless Integrity (0 Warnings)</option>
                <option value="name_asc">Student Name (A-Z)</option>
              </select>
            </div>
          </div>

          {/* Top 3 Podium Cards */}
          {rankedLeaderboard.length >= 3 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { rank: 2, sub: rankedLeaderboard[1], medal: '🥈', bg: 'bg-slate-50 border-slate-200', titleColor: 'text-slate-700' },
                { rank: 1, sub: rankedLeaderboard[0], medal: '🥇', bg: 'bg-amber-50/70 border-amber-300 ring-2 ring-amber-400/40', titleColor: 'text-amber-800' },
                { rank: 3, sub: rankedLeaderboard[2], medal: '🥉', bg: 'bg-orange-50/50 border-orange-200', titleColor: 'text-orange-800' },
              ].map(({ rank, sub, medal, bg, titleColor }) => {
                if (!sub) return null;
                return (
                  <div key={sub.id} className={`border rounded-xl p-5 flex flex-col justify-between gap-4 ${bg}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-2xl">{medal}</span>
                      <span className="text-xs font-mono-tabular font-bold px-2.5 py-1 rounded-full bg-white shadow-sm text-slate-800">
                        Rank #{rank}
                      </span>
                    </div>
                    <div>
                      <h3 className={`font-display text-base font-bold ${titleColor}`}>
                        {sub.studentName}
                      </h3>
                      <p className="text-xs text-slate-600 font-mono-tabular mt-0.5">
                        Roll No: {sub.studentRollNo} · Class {sub.studentClass} ({sub.studentSection})
                      </p>
                      <p className="text-xs text-slate-500 mt-1 truncate">
                        Test: {sub.testTitle}
                      </p>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-slate-200/60 text-xs">
                      <span className="font-mono-tabular font-bold text-lg text-slate-900">
                        {sub.percentage}%
                      </span>
                      <span className="text-[11px] font-medium text-emerald-700">
                        Score: {sub.score}/{sub.totalQuestions}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Full Ranked Leaderboard Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Full Ranked Leaderboard
              </h3>
              <span className="text-xs text-slate-500 font-mono-tabular">
                {rankedLeaderboard.length} students ranked
              </span>
            </div>

            {rankedLeaderboard.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-500">
                No submissions available for the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Rank</th>
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-4">Class / Sec</th>
                      <th className="py-3 px-4">Test</th>
                      <th className="py-3 px-4 text-right">Score</th>
                      <th className="py-3 px-4 text-right">Percentage</th>
                      <th className="py-3 px-4">Badges & Integrity</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {rankedLeaderboard.map((s, idx) => {
                      const rank = idx + 1;
                      return (
                        <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-mono-tabular font-bold text-slate-900">
                            {rank === 1 ? '🥇 #1' : rank === 2 ? '🥈 #2' : rank === 3 ? '🥉 #3' : `#${rank}`}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{s.studentName}</div>
                            <div className="text-slate-500 font-mono-tabular">{s.studentRollNo}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-700">
                            {s.studentClass} · {s.studentSection}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900">
                            {s.testTitle}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                            {s.score} / {s.totalQuestions}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-bold text-blue-700">
                            {s.percentage}%
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {rank === 1 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                                  👑 Grandmaster
                                </span>
                              )}
                              {s.percentage >= 90 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  ⚡ Apex Scorer
                                </span>
                              )}
                              {s.warningsCount === 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-100 text-blue-800 border border-blue-300">
                                  🛡️ Flawless Integrity
                                </span>
                              )}
                              {s.warningsCount > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                                  ⚠️ {s.warningsCount} Warning
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenInspect(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Filter & Export Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Results Analysis & Report Generator
                </h2>
                <p className="text-xs text-slate-500">
                  Analyze class performance, per-question accuracy, anti-cheat logs, and export official reports.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={filteredSubmissions.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Download CSV
                </button>
                <button
                  type="button"
                  onClick={handlePrintReport}
                  disabled={filteredSubmissions.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Generate Printable Report
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select
                value={selectedTestId}
                onChange={(e) => setSelectedTestId(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
            <option value="all">All Tests ({tests.length})</option>
            {tests.map((t) => (
              <option key={t.id} value={t.id}>
                {t.testCode} — {t.title}
              </option>
            ))}
          </select>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Classes</option>
            {uniqueClasses.map((c) => (
              <option key={c} value={c}>
                Class: {c}
              </option>
            ))}
          </select>

          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Sections</option>
            {uniqueSections.map((sec) => (
              <option key={sec} value={sec}>
                Section: {sec}
              </option>
            ))}
          </select>

          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Submission Types</option>
            <option value="completed">Completed Normally</option>
            <option value="time_expired">Time Expired</option>
            <option value="anti_cheat_auto_submit">Anti-Cheat Auto-Submitted</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student or roll no..."
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Submissions Analyzed</p>
          <p className="font-mono-tabular text-2xl font-bold text-slate-900">{metrics.total}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Average Score</p>
          <p className="font-mono-tabular text-2xl font-bold text-blue-700">{metrics.avgPct}%</p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            Highest: {metrics.highestPct}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Pass Rate</p>
          <p className="font-mono-tabular text-2xl font-bold text-emerald-700">
            {metrics.passRate}%
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            {metrics.passCount} of {metrics.total} passed
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Anti-Cheat Flags</p>
          <p className="font-mono-tabular text-2xl font-bold text-amber-700">
            {metrics.cheatFlagged}
          </p>
          <p className="text-xs text-slate-500 mt-1">Warnings or auto-submits</p>
        </div>
      </div>

      {/* Score Distribution Chart & Question Accuracy */}
      {filteredSubmissions.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">
              Score Distribution
            </h3>
            <p className="text-xs text-slate-500 mb-5">
              Student count across percentage brackets
            </p>
            <div className="h-52 w-full pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distribution} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip
                    contentStyle={{
                      background: '#1e293b',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">
              Question-by-Question Accuracy
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              {selectedTestId === 'all'
                ? 'Select a specific test in the filter dropdown above to inspect per-question accuracy.'
                : 'Identify which MCQs students answered correctly or struggled with.'}
            </p>
            {selectedTestId === 'all' ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                Choose a specific test above to view item-level difficulty analysis.
              </div>
            ) : questionStats.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No question statistics available.
              </div>
            ) : (
              <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                {questionStats.map((qs) => (
                  <div key={qs.index} className="space-y-1">
                    <div className="flex items-center justify-between gap-4 text-xs">
                      <span className="text-slate-800 truncate">
                        <span className="font-mono-tabular font-semibold mr-1.5">
                          Q{qs.index}.
                        </span>
                        {qs.questionText}
                      </span>
                      <span className="font-mono-tabular font-semibold text-slate-900 shrink-0">
                        {qs.accuracy}% ({qs.correct}/{qs.totalStudents})
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          qs.accuracy >= 70
                            ? 'bg-emerald-600'
                            : qs.accuracy >= 40
                              ? 'bg-amber-500'
                              : 'bg-red-600'
                        }`}
                        style={{ width: `${qs.accuracy}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Results Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Student Result Ledger
          </h3>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {filteredSubmissions.length} records
          </span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading submissions...</div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">No matching exam results</p>
            <p className="text-xs text-slate-500">
              Once students complete your published tests, their scores and anti-cheat logs will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Class / Sec</th>
                  <th className="py-3 px-4">Test</th>
                  <th className="py-3 px-4 text-right">Score</th>
                  <th className="py-3 px-4">Outcome</th>
                  <th className="py-3 px-4">Integrity</th>
                  <th className="py-3 px-4 text-right">Sheet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredSubmissions.map((s) => {
                  const passThreshold = testMap.get(s.testId)?.passingPercentage ?? 50;
                  const passed = s.percentage >= passThreshold;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900">
                        {s.studentRollNo}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{s.studentName}</div>
                        <div className="text-slate-500">{s.studentEmail}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {s.studentClass} · {s.studentSection}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{s.testTitle}</div>
                        <div className="text-slate-500">{s.subject}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">
                        <div className="font-semibold text-slate-900">
                          {s.score} / {s.totalQuestions}
                        </div>
                        <div className="text-slate-500">{s.percentage}%</div>
                      </td>
                      <td className="py-3 px-4 font-medium">
                        {passed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Passed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-700">
                            <XCircle className="w-3.5 h-3.5" />
                            Failed
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {s.submissionReason === 'anti_cheat_auto_submit' ? (
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Auto-Submitted (2/2)
                          </span>
                        ) : s.warningsCount > 0 ? (
                          <span className="text-amber-700 font-medium">
                            1 Warning
                          </span>
                        ) : (
                          <span className="text-slate-500">Clean</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenInspect(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>)}

      {/* Response Sheet Inspector Modal */}
      {inspectSubmission && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {inspectSubmission.studentName} · Roll No {inspectSubmission.studentRollNo}
                </h3>
                <p className="text-xs text-slate-500">
                  {inspectSubmission.testTitle} · Score {inspectSubmission.score}/
                  {inspectSubmission.totalQuestions} ({inspectSubmission.percentage}%) ·{' '}
                  {inspectSubmission.submissionReason}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSubmission(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              {inspectQuestions.map((q, idx) => {
                const chosen = inspectSubmission.answers[idx] ?? -1;
                const isCorrect = chosen === q.correctIndex;
                return (
                  <div
                    key={q.id}
                    className="border border-slate-200 rounded-lg p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-medium text-slate-900 text-sm">
                        <span className="font-mono-tabular text-slate-500 mr-1.5">
                          Q{idx + 1}.
                        </span>
                        {q.questionText}
                      </p>
                      <span
                        className={`font-semibold shrink-0 ${
                          chosen === -1
                            ? 'text-slate-500'
                            : isCorrect
                              ? 'text-emerald-700'
                              : 'text-red-700'
                        }`}
                      >
                        {chosen === -1 ? 'Unanswered' : isCorrect ? 'Correct' : 'Incorrect'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {q.options.map((opt, oIdx) => {
                        const letter = ['A', 'B', 'C', 'D'][oIdx];
                        const isRight = oIdx === q.correctIndex;
                        const isPicked = oIdx === chosen;
                        return (
                          <div
                            key={oIdx}
                            className={`px-3 py-2 rounded-md border ${
                              isRight
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                                : isPicked
                                  ? 'border-red-300 bg-red-50 text-red-900'
                                  : 'border-slate-200 bg-slate-50/50 text-slate-700'
                            }`}
                          >
                            <span className="font-mono-tabular font-semibold mr-1.5">
                              {letter}.
                            </span>
                            {opt}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

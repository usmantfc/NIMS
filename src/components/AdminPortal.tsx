import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { ADMIN_EMAIL, db, handleFirestoreError, OperationType } from '../firebase';
import { generateShortId, hashPassword } from '../services/api';
import { SubmissionRecord, TeacherRecord, TestRecord } from '../types';

interface AdminPortalProps {
  user: User | null;
  authReady: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  user,
  authReady,
  onSignIn,
  onSignOut,
}) => {
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [testsList, setTestsList] = useState<TestRecord[]>([]);
  const [testsCount, setTestsCount] = useState<number>(0);
  const [submissionsCount, setSubmissionsCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Create teacher form state (Full Name, Department, Username, Password only)
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [createdBanner, setCreatedBanner] = useState<{
    name: string;
    department: string;
    username: string;
    password: string;
  } | null>(null);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<TeacherRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const isAuthorizedAdmin =
    Boolean(user?.emailVerified) &&
    user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();

  const loadAdminData = useCallback(async () => {
    if (!authReady || !isAuthorizedAdmin) return;
    setLoading(true);
    try {
      const teachersQ = query(
        collection(db, 'teachers'),
        orderBy('createdAt', 'desc'),
        limit(100),
      );
      const testsQ = query(collection(db, 'tests'), limit(100));
      const subsQ = query(collection(db, 'submissions'), limit(200));

      const [tSnap, testSnap, subSnap] = await Promise.all([
        getDocs(teachersQ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'teachers')),
        getDocs(testsQ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'tests')),
        getDocs(subsQ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'submissions')),
      ]);

      setTeachers(tSnap.docs.map((d) => d.data() as TeacherRecord));
      const allTests = testSnap.docs.map((d) => d.data() as TestRecord);
      allTests.sort((a, b) => {
        const at = (a.createdAt as { seconds?: number })?.seconds ?? 0;
        const bt = (b.createdAt as { seconds?: number })?.seconds ?? 0;
        return bt - at;
      });
      setTestsList(allTests);
      setTestsCount(allTests.filter((t) => t.isPublished).length);
      setSubmissionsCount(
        subSnap.docs.filter((d) => (d.data() as SubmissionRecord).status === 'submitted').length,
      );
    } finally {
      setLoading(false);
    }
  }, [authReady, isAuthorizedAdmin]);

  const handleDeleteTest = async (test: TestRecord) => {
    if (
      !window.confirm(
        `Are you sure you want to delete test "${test.title}" (${test.testCode})? This will delete all its questions and records permanently.`,
      )
    ) {
      return;
    }
    setFormError('');
    try {
      const qSnap = await getDocs(collection(db, 'tests', test.id, 'questions')).catch(() => null);
      if (qSnap) {
        await Promise.all(qSnap.docs.map((qd) => deleteDoc(qd.ref)));
      }
      await deleteDoc(doc(db, 'tests', test.id, 'secrets', 'passcode')).catch(() => {});
      await deleteDoc(doc(db, 'tests', test.id)).catch((err) =>
        handleFirestoreError(err, OperationType.DELETE, `tests/${test.id}`),
      );
      await loadAdminData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete test.');
    }
  };

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const filteredTeachers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.username.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q),
    );
  }, [teachers, searchTerm]);

  const generateRandomPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
    let out = '';
    for (let i = 0; i < 10; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    setPassword(out);
    setShowPassword(true);
  };

  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setCreatedBanner(null);

    const cleanName = name.trim();
    const cleanDept = department.trim();
    const cleanUsername = username.trim().toLowerCase();

    if (cleanName.length < 2) {
      setFormError('Teacher full name must be at least 2 characters.');
      return;
    }
    if (cleanDept.length < 2) {
      setFormError('Please enter the teacher department.');
      return;
    }
    if (cleanUsername.length < 2 || !/^[a-zA-Z0-9_.\-]+$/.test(cleanUsername)) {
      setFormError(
        'Username must be at least 2 characters and contain only letters, numbers, dots, underscores, or hyphens.',
      );
      return;
    }
    if (password.length < 4) {
      setFormError('Password must be at least 4 characters.');
      return;
    }

    const duplicate = teachers.find(
      (t) => t.username.toLowerCase() === cleanUsername,
    );
    if (duplicate) {
      setFormError(`Username "${cleanUsername}" is already taken.`);
      return;
    }

    setCreating(true);
    try {
      const passwordHash = await hashPassword(password);
      const id = generateShortId('tch');
      const now = serverTimestamp();

      await setDoc(doc(db, 'teachers', id), {
        id,
        username: cleanUsername,
        name: cleanName,
        department: cleanDept,
        passwordHash,
        active: true,
        createdByUid: user!.uid,
        createdAt: now,
        updatedAt: now,
      }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `teachers/${id}`));

      setCreatedBanner({
        name: cleanName,
        department: cleanDept,
        username: cleanUsername,
        password,
      });

      setName('');
      setDepartment('');
      setUsername('');
      setPassword('');
      await loadAdminData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create teacher account.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (teacher: TeacherRecord) => {
    try {
      await updateDoc(doc(db, 'teachers', teacher.id), {
        active: !teacher.active,
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `teachers/${teacher.id}`));
      await loadAdminData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update teacher status.');
    }
  };

  const handleDeleteTeacher = async (teacher: TeacherRecord) => {
    try {
      await deleteDoc(doc(db, 'teachers', teacher.id)).catch((err) =>
        handleFirestoreError(err, OperationType.DELETE, `teachers/${teacher.id}`),
      );
      await loadAdminData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete teacher.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 4) return;
    setResetting(true);
    try {
      const passwordHash = await hashPassword(newPassword);
      await updateDoc(doc(db, 'teachers', resetTarget.id), {
        passwordHash,
        updatedAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, `teachers/${resetTarget.id}`),
      );
      setCreatedBanner({
        name: resetTarget.name,
        department: resetTarget.department,
        username: resetTarget.username,
        password: newPassword,
      });
      setResetTarget(null);
      setNewPassword('');
      await loadAdminData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetting(false);
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 text-center text-sm text-slate-500">
        Verifying administrator session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <p className="text-xs font-medium text-blue-700 mb-2">Restricted College Administration</p>
          <h1 className="font-display text-2xl font-bold text-slate-900 mb-3">
            Administrator Sign In
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            Access to the `/Admin` console is restricted exclusively to the authorized college
            administrator account (<span className="font-mono-tabular text-slate-900">{ADMIN_EMAIL}</span>).
            Only the administrator can create teacher accounts and passwords.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            Sign In as Administrator ({ADMIN_EMAIL})
          </button>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16">
        <div className="bg-white border border-red-200 rounded-xl p-8">
          <div className="flex items-center gap-2.5 text-red-700 mb-3">
            <ShieldAlert className="w-5 h-5" />
            <h1 className="font-display text-xl font-bold text-slate-900">
              Administrator Access Denied
            </h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            You are currently signed in as <span className="font-medium text-slate-900">{user.email}</span>.
            Only <span className="font-mono-tabular text-slate-900">{ADMIN_EMAIL}</span> is permitted
            to create and manage teacher accounts on `/Admin`.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={async () => {
                await onSignOut();
                await onSignIn();
              }}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              Switch Google Account
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeTeachersCount = teachers.filter((t) => t.active).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-blue-700 mb-1">
            Administrator Console · {ADMIN_EMAIL}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
            Faculty Account & Access Management
          </h1>
        </div>
        <button
          type="button"
          onClick={loadAdminData}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Directory
        </button>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Total Teacher Accounts</p>
          <p className="font-mono-tabular text-2xl font-bold text-slate-900">{teachers.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Active Faculty</p>
          <p className="font-mono-tabular text-2xl font-bold text-emerald-700">
            {activeTeachersCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Published MCQ Tests</p>
          <p className="font-mono-tabular text-2xl font-bold text-slate-900">{testsCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 mb-1">Completed Submissions</p>
          <p className="font-mono-tabular text-2xl font-bold text-slate-900">
            {submissionsCount}
          </p>
        </div>
      </div>

      {/* Created credentials confirmation banner */}
      {createdBanner && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-emerald-900">
              Teacher Credentials Ready — Share with {createdBanner.name}
            </p>
            <p className="text-xs text-emerald-800 font-mono-tabular">
              Department: {createdBanner.department} · Username: {createdBanner.username} ·
              Password: {createdBanner.password}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreatedBanner(null)}
            className="text-xs font-medium text-emerald-800 hover:text-emerald-950 underline self-start sm:self-center cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split: Create Form + Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Create Teacher Form */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-lg font-semibold text-slate-900 mb-1">
            Create Teacher Account
          </h2>
          <p className="text-xs text-slate-500 mb-5">
            No email required — set Full Name, Department, Username, and Password.
          </p>

          <form onSubmit={handleCreateTeacher} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Prof. Ayesha Khan"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Department
              </label>
              <input
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Computer Science"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Username
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. ayesha.cs"
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">Password</label>
                <button
                  type="button"
                  onClick={generateRandomPassword}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  Generate Strong
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 4 characters"
                  className="w-full pl-3 pr-10 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {formError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {creating ? 'Creating Account...' : 'Create Teacher Account'}
            </button>
          </form>
        </section>

        {/* Teacher Directory */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Faculty Directory
              </h2>
              <p className="text-xs text-slate-500">
                Manage teacher portal usernames, active status, and passwords.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search faculty..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {filteredTeachers.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-slate-900 mb-1">No teachers found</p>
              <p className="text-xs text-slate-500">
                {teachers.length === 0
                  ? 'Use the form on the left to create your first faculty account and password.'
                  : 'Try adjusting your search filter.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Username</th>
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredTeachers.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-slate-900">
                        {t.username}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">{t.name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{t.department}</td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {t.active ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <UserCheck className="w-3.5 h-3.5" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <UserX className="w-3.5 h-3.5" />
                            Suspended
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(t);
                              setNewPassword('');
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Reset Password"
                          >
                            <KeyRound className="w-3.5 h-3.5 inline mr-1" />
                            Password
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(t)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          >
                            {t.active ? 'Suspend' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTeacher(t)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                            title="Delete Teacher"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* College Tests Management (All Teachers) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              College Tests Management (All Faculty)
            </h2>
            <p className="text-xs text-slate-500">
              Administrator can view and delete any test created across all teacher accounts.
            </p>
          </div>
        </div>

        {testsList.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No tests created in the college portal yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Test Code</th>
                  <th className="py-3 px-4">Title</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Teacher</th>
                  <th className="py-3 px-4">Target Class</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {testsList.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-slate-900">
                      {t.testCode}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{t.title}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{t.subject}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {t.teacherName} (@{t.teacherUsername})
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {t.targetClass} (Sec {t.targetSection})
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      {t.isPublished ? (
                        <span className="text-emerald-700">Published</span>
                      ) : (
                        <span className="text-amber-700">Draft</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleDeleteTest(t)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg cursor-pointer"
                        title="Delete Test"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Test
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
            <h3 className="font-display text-lg font-semibold text-slate-900 mb-1">
              Reset Teacher Password
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              {resetTarget.name} · @{resetTarget.username} · {resetTarget.department}
            </p>
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Password
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  {resetting ? 'Updating...' : 'Save Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

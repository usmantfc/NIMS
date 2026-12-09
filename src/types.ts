export type PortalRole = 'student' | 'teacher' | 'admin';

export type QuestionSourceType = 'manual' | 'ai' | 'bulk' | 'pdf';

export interface TeacherRecord {
  id: string;
  username: string;
  name: string;
  department: string;
  passwordHash: string;
  active: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TeacherSessionUser {
  id: string;
  username: string;
  name: string;
  department: string;
  active: boolean;
}

export interface StudentProfile {
  uid: string;
  name: string;
  email: string;
  className: string;
  section: string;
  rollNo: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TestRecord {
  id: string;
  testCode: string;
  title: string;
  subject: string;
  targetClass: string;
  targetSection: string;
  teacherId: string;
  teacherUsername: string;
  teacherName: string;
  teacherOwnerUid: string;
  passcodeHash: string;
  totalDurationMinutes: number;
  perQuestionSeconds: number;
  questionCount: number;
  passingPercentage: number;
  isPublished: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DraftQuestion {
  id: string;
  questionText: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  sourceType: QuestionSourceType;
}

export interface QuestionRecord extends DraftQuestion {
  testId: string;
  orderIndex: number;
  createdAt?: unknown;
}

export type SubmissionStatus = 'in_progress' | 'submitted';
export type SubmissionReason =
  | 'in_progress'
  | 'completed'
  | 'anti_cheat_auto_submit'
  | 'time_expired';

export interface ProctoringLogEntry {
  id: string;
  type: 'tab_switch' | 'window_blur' | 'window_resize' | 'copy_paste_attempt' | 'keyboard_shortcut';
  details: string;
  timestamp: number;
}

export interface SubmissionRecord {
  id: string;
  testId: string;
  testTitle: string;
  subject: string;
  teacherId: string;
  teacherUsername: string;
  teacherOwnerUid: string;
  studentUid: string;
  studentName: string;
  studentEmail: string;
  studentClass: string;
  studentSection: string;
  studentRollNo: string;
  answers: number[];
  score: number;
  totalQuestions: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  warningsCount: number;
  currentQuestionIndex: number;
  status: SubmissionStatus;
  submissionReason: SubmissionReason;
  proctoringLogs?: ProctoringLogEntry[];
  startedAt?: unknown;
  submittedAt?: unknown;
  updatedAt?: unknown;
}

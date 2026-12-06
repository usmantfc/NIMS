/**
 * Phase 0 Security Rules Test Specification for EduExam Pro
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules.
 * Intended to run with @firebase/rules-unit-testing against the Firebase Emulator.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOWED';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Unverified Admin email spoof creating teacher',
    collectionPath: '/teachers/t1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    title: 'Student attempting to create teacher account',
    collectionPath: '/teachers/t2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    title: 'Student injecting shadow role field on profile create',
    collectionPath: '/students/student1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    title: 'Cross-student PII profile read',
    collectionPath: '/students/student2',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    title: 'Student reading teacher-private test passcode',
    collectionPath: '/tests/t1/secrets/passcode',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    title: 'Student adding question to teacher test',
    collectionPath: '/tests/t1/questions/q1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    title: 'Oversized or invalid path ID poisoning',
    collectionPath: '/tests/invalid..id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    title: 'Submission creation with forged non-server timestamp',
    collectionPath: '/submissions/t1_student1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    title: 'Student decrementing anti-cheat warningsCount',
    collectionPath: '/submissions/t1_student1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    title: 'Student modifying already submitted exam attempt',
    collectionPath: '/submissions/t1_student1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    title: 'Unscoped student list query on submissions',
    collectionPath: '/submissions',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    title: 'Teacher updating another teacher test',
    collectionPath: '/tests/otherTeacherTest',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
];

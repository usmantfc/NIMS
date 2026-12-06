# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Admin Authority**: Only verified Google account `usman.tfc@gmail.com` (`email_verified == true`) can create, update, or delete `/teachers/{teacherId}` documents (with Full Name, Department, Username, and Password).
2. **Teacher Ownership**: A test in `/tests/{testId}` must reference an existing active `/teachers/{teacherId}` document, and only Admin or the test's owner (`teacherOwnerUid == request.auth.uid`) can modify the test, its questions, or read its plaintext passcode secret.
3. **PII & Secret Isolation**: `/students/{studentUid}` is readable only by the student owner or Admin. `/tests/{testId}/secrets/passcode` is readable only by the test's teacher or Admin.
4. **Submission Integrity & Terminal Locking**: A student can create at most one submission per test (`{testId}_{studentUid}`), starting with `status == 'in_progress'`, `warningsCount == 0`, and server timestamps `request.time`. Warning counts can never decrease. Once `status == 'submitted'`, students cannot modify the submission again.
5. **Query Isolation**: Every `allow list` rule restricts `resource.data` to the authenticated caller's ownership or role (`studentUid == request.auth.uid`, `teacherEmail == request.auth.token.email`, `isPublished == true`, or `isAdmin()`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Spoof**: `request.auth.token = { email: 'usman.tfc@gmail.com', email_verified: false }` creating a teacher in `/teachers/t1` -> **PERMISSION_DENIED**.
2. **Student Creating Teacher**: Authenticated student creating `/teachers/t2` -> **PERMISSION_DENIED**.
3. **Ghost Field Shadow Injection**: Creating a `/students/{uid}` doc with extra field `role: 'admin'` -> **PERMISSION_DENIED** (`hasOnly` blocks unknown fields).
4. **Student Profile Hijack**: Student A attempting to read or write `/students/{studentB_uid}` -> **PERMISSION_DENIED**.
5. **Test Passcode Secret Snooping**: Student attempting to read `/tests/t1/secrets/passcode` -> **PERMISSION_DENIED**.
6. **Orphaned Question Write**: Non-teacher attempting to create `/tests/t1/questions/q1` -> **PERMISSION_DENIED**.
7. **ID Poisoning**: Creating a document with a 200-char ID or invalid characters (`../hack`) -> **PERMISSION_DENIED** (`isValidId`).
8. **Client Timestamp Forgery**: Creating a submission with a backdated `startedAt` not equal to `request.time` -> **PERMISSION_DENIED**.
9. **Warning Count Tampering**: Student updating an `in_progress` submission to reduce `warningsCount` from `1` to `0` -> **PERMISSION_DENIED**.
10. **Terminal State Reopening**: Student updating a `submitted` submission back to `in_progress` or changing `score` -> **PERMISSION_DENIED**.
11. **Blanket Submission Scraping**: Student querying `/submissions` without `where('studentUid', '==', auth.uid)` -> **PERMISSION_DENIED**.
12. **Teacher Cross-Tenant Tampering**: Teacher A attempting to update or delete Teacher B's test or questions -> **PERMISSION_DENIED**.

# Paskosiyahan 2026 – Gate Attendance

New Next.js App Router application for the 14th Central Student Council, PUP Biñan Campus. This app is separate from the existing PHP/MySQL Centra modules. Its UI follows Centra's monochrome palette, Trebuchet MS typography, restrained cards, scanner field, and compact attendance tables.

## Included modules

- Next.js 14, React, TypeScript, Bootstrap 5, Supabase browser client
- Centra-inspired gate and admin screens with role-restricted admin routes
- 14th CSC logo on the gate, sign-in, and admin sidebar with visible animated loading indicators
- Scanner-friendly check-in screen, section-grouped live board, SweetAlert2 feedback, and Supabase Realtime
- Staff quick-registration flow for adding an unlisted student and checking them in with one timestamped save
- Student masterlist search, manual add/edit, CSV import/export, and blacklist-preserving imports
- Blacklist/non-compliance management with CSV import, reason-required gate blocking, and history auditing
- Attendance dashboard, per-section/program/date filters, CSV exports, and CSC-branded legal-size printable/downloadable PDF forms
- Downloadable CSV templates and standardized program/year-section dropdowns for student registration
- Supabase Auth sign-in, active-profile route protection, role-based RLS, and duplicate-safe gate/blacklist database functions

## Requirements

- Node.js 20+
- A Supabase project

## Local setup

1. In Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql) for a new database. If you already have the app set up, run [`supabase/manual-student-checkin-migration.sql`](./supabase/manual-student-checkin-migration.sql) to enable staff quick registration. If applying earlier auth updates too, run [`supabase/auth-migration.sql`](./supabase/auth-migration.sql) first.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` to the Supabase Project URL and anon/publishable key.
3. Install dependencies and start the development server:

   ```sh
   npm install
   npm run dev
   ```

4. Create an account in Supabase **Authentication → Users**. Use **Add user** and set a password (or send an invite and complete it).
5. Copy that Auth user's UUID from the Users list. In SQL Editor, add an active profile for that same UUID:

   ```sql
   insert into public.profiles (id, display_name, role, is_active)
   values ('AUTH_USER_UUID_HERE', 'Event Admin', 'admin', true);
   ```

   Use `role = 'staff'` for registration-desk accounts. Repeat the Auth user and profile steps for each staff member. Do not share accounts or put passwords in SQL/source files. Public sign-up is not needed.
6. Open `http://localhost:3000`, sign in with the Auth email/password. Admin accounts land on `/admin`; staff accounts land on the gate screen.
7. Use **Admin → Students → Download CSV template** for the masterlist format, then **Import CSV**. Accepted headers include Student Number, Name, and Program Year-Section (such as `BEED 1-1`); separated Program and Year-Section columns are accepted too. Student numbers must use `0000-00000-BN-0` format; the compact equivalent without hyphens is normalized. Program aliases visible in the supplied class-directory lists (for example `BSBA HRM` and `BS PSY`) are normalized. Program/section options include BSPSYCH 3-2 and BSBA-HRM 4-1/4-2; ladderized labels such as `BSCPE 1-3 - Ladderized` are normalized to their section code. The importer reports valid/rejected counts, skips invalid program/block combinations, duplicate rows, and malformed student numbers, and offers a rejected-rows CSV with reasons. Existing blacklist status is preserved.
8. Use **Admin → Blacklist → Download CSV template** for the blacklist format, then import a CSV containing Student Number and Reason. Blacklist entries must already exist in the student masterlist.
9. Use **Admin → Attendance records** to filter by block, program, date, and student, then download a PDF, open a print form, or export CSV. Leave filters on “All sections” for the whole-event form. For test records, run [`supabase/test-data.sql`](./supabase/test-data.sql) in the SQL Editor.
10. Before the event, you can clear check-in test data and the student masterlist by running [`supabase/reset-attendance.sql`](./supabase/reset-attendance.sql) in Supabase SQL Editor. It deletes attendance logs and students; blacklist history linked to deleted students is also removed. User accounts and profiles remain. Reload registration desk pages after the reset.

The gate screen requires a signed-in active `admin` or `staff` profile. The `log_gate_attendance` database function verifies that session and inserts the authenticated user into `logged_by`; duplicate and blacklist checks remain atomic. If a number is not found, staff can add the student's name, program, and section. `register_and_log_gate_attendance` creates the student and attendance row in the same database transaction, using the database-generated `time_in` and authenticated user's ID. It refuses to overwrite a student number that already exists, so staff must use the normal check-in flow to apply blacklist and duplicate checks. Only active staff/admin sessions can read the attendance board. Supabase credentials used by the browser are the public URL and anon/publishable key only. Never put a service-role key in browser code or `NEXT_PUBLIC_*` variables.

The login flow verifies that each authenticated account has an active `profiles` row and redirects unauthorized accounts away from the gate. Only admins can open the `/admin` routes. Create, deactivate, or change account roles through Supabase Auth and `public.profiles`.

## Deployment

### Render

Create a Web Service from this project directory:

- Build command: `npm install && npm run build`
- Start command: `npm run start`
- Runtime: Node
- Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` as environment variables.

### Vercel

Import the project directory, select Next.js, and set the same two public environment variables. Apply the Supabase schema before deploying.

## Schema and data

[`supabase/schema.sql`](./supabase/schema.sql) creates profiles, students, attendance logs, blacklist audit history, event settings, RLS policies, and the gate/blacklist/quick-registration RPCs. The gate RPC serializes simultaneous check-ins per student number, returns a clear status for missing/blocked/duplicate entries, and records only `time_in`. The attendance board subscribes to Supabase Realtime and refreshes the latest 500 records when new entries arrive.

`papaparse`, `jspdf`, and `jspdf-autotable` support CSV imports and council-branded PDF attendance forms.

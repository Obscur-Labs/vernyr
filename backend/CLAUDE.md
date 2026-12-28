# backend/

## Course catalogue

The client's model (`legacy/server/routes/uni_catalogue.js`, `portal/catalogue.js`), in `models/University.ts` and `models/Course.ts`:

- A university has a University ID `<country code>-001` and `course_defaults`: intakes with opening date and deadline, English tests, application fee, minimum academic requirement. **Every course follows them** unless it sets `own_intakes` / `own_english` / `own_app_fee` / `own_academic`. Changing the settings re-applies them (`applyDefaults`).
- **Intakes repeat every year by month.** People enter a month and, if they like, an opening date and a deadline; `upcoming()` moves a start that is over to the next year when it is read (a date moved that way is `expected`), and nothing is written back. Always read a course's intakes through `intakesOf()`, never `c.intakes`. `Course.intake_months` limits a course to some of its university's months while the deadlines still come from the university.
- A course has a Course ID `<University ID>-0001`, embedded `intakes`, `english` and `academic`, and a status. Students only ever see `Published` courses, and a course is only published when `missingForPublish()` finds nothing missing.
- Courses are uploaded **one university at a time** (download that university's Excel, change it, upload it again; a file of another university is refused) or **all in one Excel** (`/admin/catalogue/bulk/*`: sheets Universities, Intakes, English tests, Courses; it creates new universities too). Both preview before they commit, share `courseRows` and `saveRows`, keep the old value where a cell is empty, and delete nothing. In the all-in-one file an error in a university's own rows holds back that university and its courses.
- `services/catalogue.ts` owns the IDs, settings, `saveCourse` (every change is written to `CourseChange`), search and the eligibility hint (a guide; the university decides).
- **Universities shipped with the code**: `backend/catalogue/universities.json` (+ `logos/`) is added at boot by `seedCatalogue()` (`services/catalogueSeed.ts`): every university the database lacks (name + country) comes in with its courses and logo; one already there, even deleted, is never touched. A university whose country is not in the masters waits for a later boot.
- Logos live on Cloudinary. `GET /api/logos/:id` is public and serves the logo or a coloured initials placeholder.

## Reports

`GET /api/admin/reports` (Admin and Manager) and the Excel exports at `/api/admin/export/:entity`, from the client's `routes/admin.js`.

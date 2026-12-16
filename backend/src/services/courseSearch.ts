import type { ICourse } from '../models/Course';
import type { IStudent } from '../models/Student';
import { Intake } from '../models/Master';
import { Shortlist } from '../models/Work';
import { fullName } from './crm';
import { courseOut, filterOptions, search } from './catalogue';
import { ctxForStudent } from './portalCtx';
import { academicSummary } from './students';

/** The course search of the CRM and of the agent portal: one catalogue, and the eligibility of one student when a student is chosen. The route loads the student, so it decides who may be chosen. */
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function searchFilters(s: IStudent | null) {
  const out: Any = { ...(await filterOptions()), intakes: (await Intake.find({ active: true }).sort({ year: 1, month: 1 }).select('name').lean()).map((x) => ({ id: String(x._id), name: x.name })) };
  if (s) out.student = { id: String(s._id), name: fullName(s), code: s.student_code, profile_line: (await academicSummary(s)).line,
    defaults: { country: s.prefs?.country_ids?.[0] ? String(s.prefs.country_ids[0]) : '', intake_id: s.prefs?.intake_id ? String(s.prefs.intake_id) : '' } };
  return out;
}
export async function searchCourses(s: IStudent | null, q: Any) {
  const c = s ? await ctxForStudent(s) : null;
  const result: Any = await search(c, q);
  const shortlisted = s ? new Set((await Shortlist.distinct('course_id', { student_id: s._id, is_deleted: false })).map(String)) : null;
  for (const row of result.rows) { if (shortlisted) row.in_shortlist = shortlisted.has(row.id); delete row.saved; if (!c) { delete row.eligibility; delete row.suggested; } }
  if (c) {
    const all0 = await search(c, { ...q, eligible: '', page: 1000 });
    result.counts = all0.rows.reduce((m: Record<string, number>, x: Any) => { m[x.eligibility.overall] = (m[x.eligibility.overall] || 0) + 1; return m; }, {});
    result.counts.all = all0.total;
  }
  return result;
}
export async function courseDetail(row: ICourse, s: IStudent | null) {
  const out = await courseOut(row, s ? await ctxForStudent(s) : null, { detail: true });
  out.status = row.status; delete out.saved;
  if (s) out.in_shortlist = !!(await Shortlist.exists({ student_id: s._id, course_id: row._id, is_deleted: false }));
  return out;
}

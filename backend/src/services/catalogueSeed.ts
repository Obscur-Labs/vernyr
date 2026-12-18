import fs from 'fs';
import path from 'path';
import University, { type IUniversity } from '../models/University';
import Course from '../models/Course';
import { Country, MasterItem } from '../models/Master';
import { ensureMasters } from './masters';
import { applyDefaults, intakeRows, nextCourseUid, nextUniCode } from './catalogue';
import { isCloudinaryConfigured, uploadBuffer } from '../config/cloudinary';

/**
 * Universities shipped with the code (backend/catalogue/universities.json and logos/): at boot each one the database
 * does not have yet, by name and country, is added with its courses and logo. One that is there, even deleted, is never
 * touched, so what Admin changes in the CRM stays. A university whose country is not in the masters waits for a later boot.
 */
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DIR = path.join(__dirname, '..', '..', 'catalogue');
const rx = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

export async function seedCatalogue() {
  const file = path.join(DIR, 'universities.json');
  if (!fs.existsSync(file)) return;
  await ensureMasters();
  const added: string[] = [], waiting: string[] = [];
  for (const u of JSON.parse(fs.readFileSync(file, 'utf8')) as Any[]) {
    const country = await Country.findOne({ $or: [{ code: u.country_code }, { name: rx(u.country) }] }).select('_id').lean();
    if (!country) { waiting.push(`${u.name} (${u.country})`); continue; }
    if (await University.exists({ name: rx(u.name), country_id: country._id })) continue;
    let uni: IUniversity | null = null;
    try {
      const { courses, country: _c, country_code: _cc, logo, ...fields } = u;
      uni = await University.create({ ...fields, country_id: country._id, uni_code: await nextUniCode(country._id) });
      for (const c of courses as Any[]) {
        const field = c.field ? await fieldId(c.field) : undefined;
        const starts = (c.intakes ?? []).filter((i: Any) => i.month);
        const rows = await intakeRows(starts);
        await Course.create({ ...c, university_id: uni._id, course_uid: await nextCourseUid(uni), field_of_study_id: field, intakes: rows.map((r, n) => ({ ...starts[n], ...r })) });
      }
      await applyDefaults(uni._id);
      if (logo && isCloudinaryConfigured() && fs.existsSync(path.join(DIR, 'logos', logo))) {
        const buffer = fs.readFileSync(path.join(DIR, 'logos', logo)), mimetype = logo.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
        const a = await uploadBuffer({ buffer, mimetype, originalname: logo, size: buffer.length } as Express.Multer.File, 'logos');
        await University.updateOne({ _id: uni._id }, { logo_url: a.url, logo_public_id: a.publicId, logo_updated_at: new Date() });
      }
      added.push(`${uni.uni_code} ${u.name} (${courses.length} courses)`);
    } catch (err) {
      // half a university is worse than none: the next boot tries again
      console.error('[catalogue] could not add', u.name, err);
      if (uni) { await Course.deleteMany({ university_id: uni._id }); await University.deleteOne({ _id: uni._id }); }
    }
  }
  if (added.length) console.log(`[catalogue] added ${added.length} universities: ${added.join(', ')}`);
  if (waiting.length) console.warn(`[catalogue] waiting for their country in the masters: ${waiting.join(', ')}`);
}

async function fieldId(name: string) {
  const f = await MasterItem.findOne({ type: 'field_of_study', name: rx(name) }).select('_id').lean();
  if (f) return f._id;
  const sort = ((await MasterItem.findOne({ type: 'field_of_study' }).sort({ sort: -1 }).select('sort').lean())?.sort ?? 0) + 1;
  return (await MasterItem.create({ type: 'field_of_study', name, active: true, sort }))._id;
}

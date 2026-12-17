/**
 * Security regression suite.
 *
 * Every check here stands for a hole that was open in this codebase, or one the
 * ported client API must never open: a student reading another student's
 * records, posting into someone else's thread, a token of one kind used on the
 * other app, `/auth/me` handing back its own bcrypt hash. They fail loudly if
 * any of those come back.
 *
 * Needs a local mongod. It seeds and then DROPS the database it points at, so
 * it refuses to run against anything but its own scratch database.
 *
 *   npm run test:security
 */
process.env.MODE = 'local';
const SCRATCH_DB = 'vernyr_sec_smoke';
process.env.LOCAL_MONGODB_URI = `mongodb://127.0.0.1:27017/${SCRATCH_DB}`;
process.env.JWT_SECRET = 'smoke-test-secret';
process.env.LOCAL_CLIENT_CRM_URL = 'http://localhost:3000';
process.env.LOCAL_CLIENT_STUDENT_URL = 'http://localhost:3001';
process.env.PORT = '5099';
process.env.MAIL_PROVIDER = 'sandbox';
delete process.env.ENABLE_DEV_ROUTES;

const path = require('path');
const ROOT = path.resolve(__dirname, '..').split(path.sep).join('/');

// env.ts calls dotenv.config(), which reads ./.env relative to the working
// directory. Run from a directory that has none, so the suite tests the code
// rather than whatever the developer's own backend/.env happens to say.
process.chdir(require('os').tmpdir());
require('ts-node').register({ transpileOnly: true, project: ROOT + '/tsconfig.json' });
require(ROOT + '/src/index.ts');

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const m = (p) => require(ROOT + '/src/models/' + p);
const Student = m('Student').default;
const PortalAccount = m('PortalAccount').default;
const User = m('User').default;
const Conversation = m('Conversation').default;
const { MasterItem } = m('Master');
const { Application, StudentDocument, Payment, Shortlist } = m('Work');
const { ChatMessage, OfferCondition } = m('Portal');
const { SignedDocument, DocumentVerification } = m('Privacy');
const { Agent, AgentSignedDocument, AgentCommission, AgentMessage } = { Agent: m('Agent').default, ...m('Agent') };
const { agentToken } = require(ROOT + '/src/middleware/agent');
const { signPack } = require(ROOT + '/src/services/consent');
const { previewToken } = require(ROOT + '/src/middleware/portal');

const BASE = 'http://127.0.0.1:5099';
const api = (p, opts = {}, token) => fetch(BASE + p, {
  ...opts,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) },
});
const json = async (r) => { try { return await r.json(); } catch { return null; } };
const refused = (s) => s === 403 || s === 404;

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
}
async function login(identifier, password, app) {
  const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password, app }) });
  const j = await json(r);
  return { status: r.status, token: j && j.token, body: j || {} };
}

async function main() {
  // This suite deletes collections. Never let it point anywhere but its own scratch database.
  if (mongoose.connection.name !== SCRATCH_DB) {
    console.error(`Refusing to run against "${mongoose.connection.name}" - expected "${SCRATCH_DB}"`);
    process.exit(1);
  }
  await mongoose.connection.dropDatabase();

  // ── Seed two unrelated students plus a counsellor ──────────────────────────
  const verified = new Date();
  const [alice, bob] = await Student.create([
    { student_code: 'LE-SMOKE-0001', first_name: 'Alice', last_name: 'A', email: 'alice@example.com' },
    { student_code: 'LE-SMOKE-0002', first_name: 'Bob', last_name: 'B', email: 'bob@example.com' },
  ]);
  const counsellor = await User.create({ name: 'Cara', username: 'cara.c', email: 'cara@example.com', password: 'Secret#12345', role: 'counsellor', emailVerifiedAt: verified });
  const aliceLogin = await PortalAccount.create({ name: 'Alice A', username: 'alice.s', email: 'alice@example.com', password: 'Secret#12345', role: 'student', studentId: alice._id, status: 'Active', isActive: true, emailVerifiedAt: verified });
  const bobLogin = await PortalAccount.create({ name: 'Bob B', username: 'bob.s', email: 'bob@example.com', password: 'Secret#12345', role: 'student', studentId: bob._id, status: 'Active', isActive: true, emailVerifiedAt: verified });

  // Alice has signed the Declaration (so her writes pass the consent gate); Bob has not.
  const pack = await signPack();
  await SignedDocument.create({ doc_code: 'SD-SMOKE-1', doc_type: 'student_consent', student_user_id: aliceLogin._id, student_id: alice._id, content_hash: pack.hash, typed_name: 'Alice A' });

  // Bob's private records: nothing here should ever reach Alice.
  const passport = await MasterItem.create({ type: 'document_type', name: 'Passport', active: true });
  const bobDoc = await StudentDocument.create({ student_id: bob._id, document_type_id: passport._id, status: 'Uploaded', shared_with_student: true,
    versions: [{ version_no: 1, url: 'https://example.com/bob-passport.pdf', stored_name: 'bob.pdf', uploaded_by_type: 'student' }] });
  bobDoc.current_version_id = bobDoc.versions[0]._id; await bobDoc.save();
  const bobApp = await Application.create({ application_code: 'A-SMOKE-1', student_id: bob._id, stage: 'conditional_offer', source_channel: 'portal' });
  const bobPay = await Payment.create({ student_id: bob._id, payment_for: 'La Europa service fee', amount: 5000, currency: 'INR', payment_date: '2026-01-01', mode: 'UPI' });
  const bobSl = await Shortlist.create({ student_id: bob._id, status: 'Shared with student', currency: 'EUR' });
  const bobCond = await OfferCondition.create({ application_id: bobApp._id, text: 'Send transcript' });
  const bobMsg = await ChatMessage.create({ student_id: bob._id, sender_type: 'student', sender_user_id: bobLogin._id, body: 'private' });
  const bobThread = await Conversation.create({ participants: [bobLogin._id, counsellor._id], studentId: bob._id });

  // ── Sign-in and the hash ───────────────────────────────────────────────────
  const a = await login('alice.s', 'Secret#12345', 'portal');
  check('student can sign in', a.status === 200 && !!a.token, 'status ' + a.status);
  check('login response carries no password hash', !('password' in (a.body.user || {})));
  const meBody = await json(await api('/api/auth/me', {}, a.token));
  check('GET /auth/me does not leak the bcrypt hash', meBody && !('password' in meBody) && !('password' in (meBody.user || {})));
  const injLogin = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identifier: { $ne: null }, password: { $ne: null }, app: 'portal' }) });
  check('operator injection in the login body does not sign in', injLogin.status !== 200, 'status ' + injLogin.status);
  const wrongApp = await login('alice.s', 'Secret#12345', 'crm');
  check('a student login is refused by the CRM', wrongApp.status !== 200, 'status ' + wrongApp.status);

  // ── Cross-student reads through the portal ─────────────────────────────────
  const pDocs = await json(await api('/api/portal/documents', {}, a.token));
  const docIds = JSON.stringify(pDocs || {});
  check("portal documents exclude another student's documents", !!pDocs && !docIds.includes(String(bobDoc._id)));
  const pVer = await api(`/api/portal/documents/${bobDoc._id}/versions`, {}, a.token);
  check("portal refuses another student's document versions", refused(pVer.status), 'status ' + pVer.status);
  const pApp = await api('/api/portal/applications/' + bobApp._id, {}, a.token);
  check("portal refuses another student's application", refused(pApp.status), 'status ' + pApp.status);
  const pPays = await json(await api('/api/portal/payments', {}, a.token));
  check("portal payments exclude another student's payments", !!pPays && !JSON.stringify(pPays).includes('5000'));
  const pChat = await json(await api('/api/portal/chat/messages', {}, a.token));
  check("portal chat does not show another student's messages", !!pChat && !JSON.stringify(pChat).includes('private'));

  // ── Cross-student writes through the portal ────────────────────────────────
  const editMsg = await api('/api/portal/chat/messages/' + bobMsg._id, { method: 'PATCH', body: JSON.stringify({ body: 'injected' }) }, a.token);
  check("portal refuses editing another student's chat message", refused(editMsg.status), 'status ' + editMsg.status);
  const acceptSl = await api(`/api/portal/shortlist/${bobSl._id}/accept`, { method: 'POST', body: '{}' }, a.token);
  check("portal refuses accepting another student's shortlist option", refused(acceptSl.status), 'status ' + acceptSl.status);
  const offer = await api(`/api/portal/applications/${bobApp._id}/accept-offer`, { method: 'POST', body: JSON.stringify({ confirm: true }) }, a.token);
  check("portal refuses accepting another student's offer", refused(offer.status), 'status ' + offer.status);
  const proof = await api(`/api/portal/offer-conditions/${bobCond._id}/proof`, { method: 'POST', body: '{}' }, a.token);
  check("portal refuses a proof on another student's offer condition", refused(proof.status), 'status ' + proof.status);

  // ── Gates: consent, preview, token kinds ───────────────────────────────────
  const b = await login('bob.s', 'Secret#12345', 'portal');
  const gate = await api('/api/portal/callback', { method: 'POST', body: '{}' }, b.token);
  check('a write before signing the Declaration is refused (428)', gate.status === 428, 'status ' + gate.status);
  const pv = previewToken(aliceLogin._id, String(counsellor._id));
  const pvWrite = await api('/api/portal/callback', { method: 'POST', body: '{}' }, pv);
  check('a staff preview token cannot write', pvWrite.status === 403, 'status ' + pvWrite.status);
  const c = await login('cara.c', 'Secret#12345', 'crm');
  check('counsellor can sign in', c.status === 200 && !!c.token, 'status ' + c.status);
  const staffOnPortal = await api('/api/portal/me', {}, c.token);
  check('a staff token is refused by the portal API', staffOnPortal.status === 403, 'status ' + staffOnPortal.status);
  const forged = jwt.sign({ id: String(counsellor._id), role: 'student', name: 'x' }, 'smoke-test-secret');
  const forgedRole = await api('/api/portal/me', {}, forged);
  check('a token claiming the student role for a staff id is refused', forgedRole.status === 403 || forgedRole.status === 401, 'status ' + forgedRole.status);

  // ── Student token on staff routes ──────────────────────────────────────────
  const sStudent = await api('/api/students/' + bob._id, {}, a.token);
  check("a student token cannot read another student's CRM record", refused(sStudent.status), 'status ' + sStudent.status);
  const sOwn = await api('/api/students/' + alice._id, { method: 'PUT', body: JSON.stringify({ status: 'Enrolled' }) }, a.token);
  check('a student token cannot write its own CRM record', refused(sOwn.status), 'status ' + sOwn.status);
  const sDocs = await api(`/api/students/${bob._id}/documents`, {}, a.token);
  check("a student token cannot list another student's CRM documents", refused(sDocs.status), 'status ' + sDocs.status);
  const sLeads = await api('/api/leads', {}, a.token);
  check('a student token cannot list leads', refused(sLeads.status), 'status ' + sLeads.status);
  const sNewLead = await api('/api/leads', { method: 'POST', body: JSON.stringify({ first_name: 'Eve', phone: '9999999999', status: 'New' }) }, a.token);
  check('a student token cannot create a lead', refused(sNewLead.status), 'status ' + sNewLead.status);
  const sMeta = await api('/api/meta', {}, a.token);
  check('a student token cannot read the staff list in /meta', refused(sMeta.status), 'status ' + sMeta.status);
  const sCouns = await api('/api/counsellors', {}, a.token);
  check('a student token cannot list counsellors', refused(sCouns.status), 'status ' + sCouns.status);
  const sTasks = await api('/api/tasks', {}, a.token);
  check('a student token cannot list staff tasks', refused(sTasks.status), 'status ' + sTasks.status);

  // ── Staff chat threads (the dump's messages module) ────────────────────────
  const intoThread = await api('/api/messages/send', { method: 'POST', body: JSON.stringify({ conversationId: String(bobThread._id), text: 'injected' }) }, a.token);
  check('POST /messages/send refuses a thread the caller is not in', refused(intoThread.status), 'status ' + intoThread.status);
  const readThread = await api('/api/messages/' + bobThread._id, {}, a.token);
  check('GET /messages/:conversationId refuses a foreign thread', refused(readThread.status), 'status ' + readThread.status);
  const s2s = await api('/api/messages/conversation', { method: 'POST', body: JSON.stringify({ participantId: String(bobLogin._id) }) }, a.token);
  check('a student cannot open a chat with another student', refused(s2s.status), 'status ' + s2s.status);

  // ── Privilege escalation on the members surface ────────────────────────────
  const mintAdmin = await api('/api/users', { method: 'POST', body: JSON.stringify({ name: 'Mallory', username: 'mallory', email: 'm@example.com', password: 'Secret#12345', role: 'admin' }) }, c.token);
  check('a counsellor cannot mint an admin', mintAdmin.status === 403 || mintAdmin.status === 400, 'status ' + mintAdmin.status);
  const squat = await api('/api/users/' + counsellor._id, { method: 'PUT', body: JSON.stringify({ name: 'Cara', username: 'alice.s' }) }, c.token);
  check("staff cannot take a portal account's username", squat.status === 409 || squat.status === 403, 'status ' + squat.status);
  const superMe = await api(`/api/console/users/${counsellor._id}/super`, { method: 'POST', body: JSON.stringify({ on: true }) }, c.token);
  check('a counsellor cannot make anyone Super Admin', refused(superMe.status), 'status ' + superMe.status);

  // ── Public surfaces ────────────────────────────────────────────────────────
  const inv = await json(await api('/api/portal/auth/invite/not-a-token'));
  check('an unknown invite token is not valid', inv && inv.valid === false);
  const ver = await json(await api('/api/legal/verify?id=SD-SMOKE-1'));
  check('the public document check shows initials, not the name', ver && ver.valid === true && !JSON.stringify(ver).includes('Alice'), JSON.stringify(ver || {}).slice(0, 80));
  const badQr = await json(await api('/api/legal/verify?id=SD-SMOKE-1&k=00000000000000000000'));
  check('a forged QR key is refused', badQr && badQr.valid === false);
  const noOtp = await api('/api/legal/verify/document', { method: 'POST', body: JSON.stringify({ view: { $ne: null } }) });
  check('a signed document cannot be opened without the email code', noOtp.status === 410, 'status ' + noOtp.status);
  // Alice is not Cara's student
  const ask = await DocumentVerification.create({ doc_code: 'SD-SMOKE-1', status: 'Pending', student_id: alice._id, name: 'Val', organisation: 'Uni', designation: 'Officer', purpose: 'Admission', email: 'val@example.com', mobile: '+910000000000', verified_at: verified });
  const askStudent = await api(`/api/verification-requests/${ask._id}/approve`, { method: 'POST' }, a.token);
  check('a student cannot approve a verification request', refused(askStudent.status), 'status ' + askStudent.status);
  const askOther = await api(`/api/verification-requests/${ask._id}/approve`, { method: 'POST' }, c.token);
  check("a counsellor cannot approve a request about another counsellor's student", refused(askOther.status), 'status ' + askOther.status);
  const askList = await json(await api('/api/verification-requests', {}, c.token));
  check("a counsellor does not see other students' verification requests", askList && askList.rows.length === 0, JSON.stringify(askList || {}).slice(0, 80));

  // ── University partner portal ──────────────────────────────────────────────
  const uStudent = await api('/api/university/me', {}, a.token);
  check('a student token is refused by the university portal', uStudent.status === 403, 'status ' + uStudent.status);
  const uStaff = await api('/api/university/applications', {}, c.token);
  check('a staff token is refused by the university portal', uStaff.status === 403, 'status ' + uStaff.status);
  const uFile = await api(`/api/university/file/s/${bobDoc._id}?u=${bobDoc._id}&exp=${Date.now() + 60000}&d=inline&sig=forged`);
  check('a forged university file link is refused', uFile.status === 403, 'status ' + uFile.status);
  const uQueue = await api('/api/university-updates', {}, a.token);
  check('a student token cannot read the university updates queue', refused(uQueue.status), 'status ' + uQueue.status);
  const uAcc = await api('/api/admin/uni-accounts', {}, c.token);
  check('a counsellor cannot open university accounts', uAcc.status === 403, 'status ' + uAcc.status);
  // ── Agent portal ───────────────────────────────────────────────────────────
  const asked = await api('/api/agent/auth/request', { method: 'POST', body: JSON.stringify({ company_name: 'Ask Co', signatory_name: 'Ask Person', email: 'ask@example.com', country_code: '+91', phone: '9800000001' }) });
  const askLogin = await api('/api/agent/auth/login', { method: 'POST', body: JSON.stringify({ email: 'ask@example.com', password: 'Secret#12345' }) });
  check('an agent request does not open a login', asked.status === 200 && askLogin.status === 401, `${asked.status} / ${askLogin.status}`);
  const agentBase = { country_code: '+91', phone: '9800000002', registration_no: 'R1', address: 'Street 1', designation: 'Director', password: 'Secret#12345', status: 'Active', emailVerifiedAt: verified };
  const boss = await User.create({ name: 'Other', username: 'other.c', email: 'other.c@example.com', password: 'Secret#12345', role: 'counsellor', emailVerifiedAt: verified });
  const mkAgent = (n, x) => Agent.create({ ...agentBase, name: n, signatory_name: n, company_name: n + ' Co', email: n.toLowerCase() + '@agent.example.com', agent_code: 'LE-AG-' + n, counsellor_id: boss._id, ...x });
  const [ag1, ag2, ag3] = [await mkAgent('One', { signed_at: verified }), await mkAgent('Two', { signed_at: verified }), await mkAgent('Three')];
  const [t1, t3] = [agentToken(ag1), agentToken(ag3)];
  const own1 = await Student.create({ student_code: 'LE-SMOKE-0003', first_name: 'Own', last_name: 'O', email: 'own@example.com', agent_id: ag1._id, primary_counsellor_id: boss._id });
  const other2 = await Student.create({ student_code: 'LE-SMOKE-0004', first_name: 'Not', last_name: 'N', email: 'not@example.com', agent_id: ag2._id, primary_counsellor_id: boss._id });
  const otherApp = await Application.create({ application_code: 'A-SMOKE-2', student_id: other2._id, stage: 'conditional_offer', source_channel: 'portal' });
  const otherCom = await AgentCommission.create({ agent_id: ag2._id, title: 'x', amount: 1, currency: 'EUR', status: 'Paid', file: { url: 'https://example.com/a.pdf', name: 'a.pdf' }, created_by: boss._id });
  const otherChat = await AgentMessage.create({ agent_id: ag2._id, sender: 'agent', sender_name: 'Two', student_id: other2._id, body: 'private', attachments: [{ url: 'https://example.com/b.pdf', name: 'b.pdf' }], sent_at: verified });
  const { AgentInvoice, ServiceInvoice } = require(ROOT + '/src/models/Invoice');
  const invBase = { fy: '26-27', description: 'x', taxable: 100, total: 118, igst: 18, supply_type: 'inter', invoice_date: '2026-04-01', due_date: '2026-04-08' };
  const otherInv = await AgentInvoice.create({ ...invBase, invoice_no: 'AGT/T/2', agent_id: ag2._id, agent_code: 'AG-Two', proofs: [{ utr: 'UTR-PRIVATE', file: { url: 'https://example.com/c.pdf', name: 'c.pdf' } }] });
  const ownInv = await AgentInvoice.create({ ...invBase, invoice_no: 'AGT/T/1', agent_id: ag1._id, agent_code: 'AG-One' });
  const studentInv = await ServiceInvoice.create({ ...invBase, invoice_no: 'LE-SF/T/1', student_id: bob._id, student_code: 'x' });
  const a1 = (u, o) => api('/api/agent' + u, o, t1);
  const ownOk = await a1('/students/' + own1._id);
  check('an agent opens their own student', ownOk.status === 200, 'status ' + ownOk.status);
  check('the agent portal never shows the LE- code prefix', !/LE-/.test(await ownOk.text()));
  const agentReads = ['/students/' + other2._id, `/students/${other2._id}/documents`, `/students/${other2._id}/information`, `/students/${other2._id}/applications`, '/applications/' + otherApp._id, '/students/' + bob._id,
    `/students/${own1._id}/documents/${bobDoc._id}/file`, `/commission/${otherCom._id}/file`, '/chat/files/' + otherChat.attachments[0]._id, '/chat/' + other2._id, '/chat/' + bob._id];
  for (const x of [otherInv, studentInv]) agentReads.push(`/invoices/${x._id}/invoice.pdf`, `/invoices/${x._id}/receipt.pdf`);
  const agentGot = []; for (const u of agentReads) agentGot.push((await a1(u)).status);
  check("an agent cannot open another agent's or Vernyr's own student, files, chat or commission", agentGot.every((x) => x === 404), agentGot.join(' '));
  const agentWrites = [['PUT', `/students/${other2._id}/information/personal`, {}], ['POST', `/students/${other2._id}/applications`, { agreed: [true, true, true, true] }], ['POST', '/chat', { student_id: other2._id, body: 'x' }], ['POST', `/applications/${otherApp._id}/offer`, { answer: 'accept', confirm: true }]];
  const agentPut = []; for (const [method, u, body] of agentWrites) agentPut.push((await a1(u, { method, body: JSON.stringify(body) })).status);
  check("an agent cannot change another agent's student", agentPut.every((x) => x === 404), agentPut.join(' '));
  const appSteal = await a1('/chat', { method: 'POST', body: JSON.stringify({ student_id: own1._id, app_id: otherApp._id, body: 'x' }) });
  check("a chat message cannot name another student's application", appSteal.status === 400, 'status ' + appSteal.status);
  const ctxSteal = await a1('/courses?student=' + other2._id);
  check("course search does not accept another agent's student", ctxSteal.status === 404, 'status ' + ctxSteal.status);
  const crossed = []; for (const u of ['/api/students', '/api/agents', '/api/portal/me', '/api/meta', '/api/university/me', '/api/auth/me', '/api/messages/conversations']) crossed.push((await api(u, {}, t1)).status);
  check('an agent token is refused by the CRM, student and university APIs', crossed.every((x) => x >= 401 && x <= 404), crossed.join(' '));
  const intoAgent = []; for (const t of [a.token, c.token]) intoAgent.push((await api('/api/agent/students', {}, t)).status);
  check('student and staff tokens are refused by the agent portal', intoAgent.every((x) => x === 401), intoAgent.join(' '));
  const fakeType = await api('/api/agent/me', {}, jwt.sign({ aid: String(ag1._id) }, process.env.JWT_SECRET));
  check('a token without the agent type is refused', fakeType.status === 401, 'status ' + fakeType.status);
  const proofTo = []; for (const x of [otherInv, studentInv]) { const f = new FormData(); f.append('utr', 'UTR123456'); proofTo.push((await fetch(BASE + `/api/agent/invoices/${x._id}/proof`, { method: 'POST', headers: { Authorization: 'Bearer ' + t1 }, body: f })).status); }
  const ownList = await json(await a1('/invoices'));
  check("an agent sees only their own invoices and cannot send a proof for another's", proofTo.every((x) => x === 404 || x === 503) && ownList.rows.length === 1 && ownList.rows[0].id === String(ownInv._id), proofTo.join(' '));
  const unsigned = []; for (const u of ['/students', '/dashboard', '/courses', '/commission', '/commission-structure', '/chat', '/invoices']) unsigned.push((await api('/api/agent' + u, {}, t3)).status);
  check('nothing opens before the agent signs the Declaration & Consent', unsigned.every((x) => x === 428), unsigned.join(' '));
  // called directly: without file storage the route answers 503 before it looks at the code
  const SIGN = require(ROOT + '/src/services/agentSign');
  const signBody = { document_hash: (await SIGN.pack(ag3)).hash, scrolled_to_end: true, typed_name: 'Three' };
  const sent = await SIGN.sendCode(ag3, '127.0.0.1');
  const otherCode = await SIGN.sendCode(ag2, '127.0.0.1');
  const signTries = [];
  for (const x of [{}, { otp_id: { $ne: null }, code: { $ne: null } }, { otp_id: sent.otp_id, code: 'abcdef' }, { otp_id: otherCode.otp_id, code: '000000' }])
    signTries.push(await SIGN.sign({ ip: '127.0.0.1', headers: {} }, ag3, { ...signBody, ...x }, 600).then(() => 'signed', (e) => e.constructor.name));
  check('the agreement cannot be signed without the right email code', signTries.every((x) => x === 'CodeError') && (await AgentSignedDocument.countDocuments({})) === 0, signTries.join(' '));
  const legalOpen = [(await api('/api/legal/agent_agreement')).status, (await api('/api/legal/agent_consent')).status];
  check('the Agent Constitution is public, the Declaration is not', legalOpen[0] === 200 && legalOpen[1] === 404, legalOpen.join(' '));
  // ag1 has no signature for the current versions
  const oldVersion = await a1('/students', { method: 'POST', body: JSON.stringify({ first_name: 'New', last_name: 'N', email: 'new1@example.com', country_code: '+91', phone: '9800000077', consent: true }) });
  check('an agent with an older agreement cannot add a student', oldVersion.status === 400 && (await json(oldVersion)).code === 'new_version', 'status ' + oldVersion.status);
  const bankBody = { country: 'India', account_name: 'One Co', bank_name: 'Bank', account_no: '123456789012', account_no_again: '123456789012', ifsc: 'HDFC0001234' };
  const putBank = async (x) => (await a1('/bank', { method: 'PUT', body: JSON.stringify({ ...bankBody, ...x }) })).status;
  const bankNoPw = [await putBank({}), await putBank({ password: 'wrong' }), await putBank({ password: { $ne: null } })];
  check('bank details cannot be changed without the password', bankNoPw.every((x) => x === 400), bankNoPw.join(' '));
  const bankOk = await putBank({ password: 'Secret#12345' });
  const bankRaw = JSON.stringify(await Agent.findById(ag1._id).lean()), bankOut = await (await a1('/bank')).text();
  check('the bank account number is stored encrypted and never sent back in full', bankOk === 200 && !bankRaw.includes('123456789012') && bankOut.includes('9012') && !bankOut.includes('123456789012'), 'status ' + bankOk);
  const bossLogin = await login('other.c', 'Secret#12345', 'crm');
  const bankStaff = [(await api(`/api/agents/${ag1._id}/bank`, {}, bossLogin.token)).status, (await api(`/api/agents/${ag1._id}/bank`, {}, c.token)).status];
  check('a counsellor cannot read the bank account of an agent', !!bossLogin.token && bankStaff.every(refused), bankStaff.join(' '));
  const noStudent = []; for (const student_id of [undefined, 'x', String(other2._id), String(bob._id)]) { const r = await api(`/api/agents/${ag1._id}/invoices`, { method: 'POST', body: JSON.stringify({ service_code: 'A', amount: 100, pos_code: '24', student_id }) }, bossLogin.token), j = await json(r); noStudent.push(r.status === 400 && !!j?.errors?.student_id); }
  check("an agent invoice needs a student of that agent", noStudent.every(Boolean), noStudent.join(' '));
  // ag1's counsellor is not Cara
  const caraAgents = await json(await api('/api/agents', {}, c.token));
  const caraOne = []; for (const u of ['', '/chat', '/chat/general', '/chat/' + own1._id, '/agreement.pdf', '/invoices']) caraOne.push((await api(`/api/agents/${ag1._id}${u}`, {}, c.token)).status);
  for (const [m, u] of [['GET', 'invoice.pdf'], ['POST', 'paid'], ['POST', 'reject'], ['POST', 'cancel']]) caraOne.push((await api(`/api/agent-invoices/${ownInv._id}/${u}`, { method: m, ...(m === 'POST' ? { body: JSON.stringify({ reason: 'x', mode: 'UPI', payment_date: '2026-04-02' }) } : {}) }, c.token)).status);
  check("a counsellor does not see another counsellor's agents", caraAgents && caraAgents.rows.length === 0 && caraOne.every(refused), caraOne.join(' '));
  const req1 = await Agent.findOne({ email: 'ask@example.com' });
  const staffWrites = []; for (const [method, u] of [['POST', '/agents'], ['POST', `/agents/${req1._id}/approve`], ['POST', `/agents/${ag1._id}/suspend`], ['POST', '/commission-structure'], ['DELETE', '/agent-commissions/' + otherCom._id]])
    staffWrites.push((await api('/api' + u, { method, body: JSON.stringify({ counsellor_id: counsellor._id, reason: 'x' }) }, c.token)).status);
  check('a counsellor cannot approve or pause agents, or change commission', staffWrites.every(refused), staffWrites.join(' '));
  await Agent.updateOne({ _id: ag1._id }, { status: 'Suspended' });
  const paused = await a1('/me');
  check('a paused agent is logged out at once', paused.status === 401, 'status ' + paused.status);
  const badVerify = []; for (const k of ['', '00000000000000000000', '%C3%A9'.repeat(20)]) badVerify.push((await api('/api/agent/auth/verify?id=AC-2026-00001&k=' + k)).status);
  check('the agreement check tells nothing without the QR key', badVerify.every((x) => x === 404), badVerify.join(' '));

  // ── Admin email: Admin role only ───────────────────────────────────────────
  const mailBody = JSON.stringify({ subject: 'x', message: 'x', audience: { students: { on: true } } });
  const cMail = await api('/api/console/mail/send', { method: 'POST', body: mailBody }, c.token);
  check('a counsellor cannot send an admin email', cMail.status === 403, 'status ' + cMail.status);
  const sMail = await api('/api/console/mail/send', { method: 'POST', body: mailBody }, a.token);
  check('a student token cannot send an admin email', refused(sMail.status), 'status ' + sMail.status);
  const dev = await api('/api/dev/users', {}, a.token);
  check('dev console is not mounted without ENABLE_DEV_ROUTES', dev.status === 404, 'status ' + dev.status);

  // ── Signed out by an admin ─────────────────────────────────────────────────
  await PortalAccount.updateOne({ _id: aliceLogin._id }, { sessionsEndedAt: new Date(Date.now() + 5000) });
  require(ROOT + '/src/services/access').invalidateUser(String(aliceLogin._id));
  const ended = await api('/api/auth/me', {}, a.token);
  check('a token issued before "sign out" is refused', ended.status === 401, 'status ' + ended.status);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await mongoose.connection.dropDatabase();
  process.exit(failed.length ? 1 : 0);
}

setTimeout(() => { main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); }); }, 5000);

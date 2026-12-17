/**
 * Creates a CRM Admin (username + password) or a Super Admin (email + password, then email code and Google Authenticator at every login).
 * The Super Admin is a separate account; without one nobody can approve the systems staff log in from.
 *
 *   npm run bootstrap -- --super           creates a Super Admin (add --live for the live database)
 *   npm run bootstrap                     asks for username, name and password (local database)
 *   npm run bootstrap -- --live           the live database
 *   npm run bootstrap -- --live --username yaksh --name "Yaksh" --email you@example.com --password "..."
 *
 * Leave the password empty to get a generated one, printed once.
 *
 *   npm run bootstrap -- --live --reset    sets a new password on an existing staff username (or email), unlocks it, signs out every session.
 *                                          For a Super Admin it also clears Google Authenticator, which is set up again at the next login.
 *
 *   npm run bootstrap -- --live --to-admin  turns an old Super Admin (the system once made the first Admin one by itself) into a normal Admin.
 *                                          Create the separate Super Admin first; finance and signing rights stay.
 */
import crypto from 'crypto';
import readline from 'readline/promises';
import mongoose from 'mongoose';
import { USERNAME_RE } from '../models/accountFields';
import { passwordProblem } from '../services/passwords';

const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

async function main() {
  if (process.argv.includes('--live')) process.env.MODE = 'live';
  // loaded after MODE is set: env.ts picks LOCAL_ or LIVE_ values when it is first imported
  const { env } = await import('../config/env');
  const { default: User } = await import('../models/User');
  const { credentialConflict } = await import('../services/accounts');
  const { LoginGuard } = await import('../models/Security');

  const toAdmin = process.argv.includes('--to-admin'), reset = process.argv.includes('--reset') && !toAdmin, sup = process.argv.includes('--super') && !reset && !toAdmin;
  console.log(`${toAdmin ? 'Turn a Super Admin into a normal Admin' : reset ? 'Reset a staff password' : sup ? 'Create a Super Admin' : 'Create a CRM Admin'} (${env.mode} database)`);
  const username = sup ? '' : (arg('username') || ((reset || toAdmin) && arg('email')) || await ask(reset || toAdmin ? 'Username or email: ' : 'Username: ')).toLowerCase();
  if (toAdmin) {
    await mongoose.connect(env.mongoUri);
    console.log(`Connected (database: ${mongoose.connection.db?.databaseName})`);
    const user = await User.findOne({ ...(username.includes('@') ? { email: username } : { username }), is_super_admin: true });
    if (!user) throw new Error(`No Super Admin "${username}" in this database.`);
    if (!(await User.exists({ _id: { $ne: user._id }, is_super_admin: true, isActive: true, email: { $nin: [null, ''] } }))) throw new Error('This is the only Super Admin. Create the new one first: npm run bootstrap -- --super');
    if (!user.username) {
      const name = (arg('new-username') || await ask('An Admin needs a username. Username: ')).toLowerCase();
      const problem = USERNAME_RE.test(name) ? await credentialConflict({ username: name }, String(user._id)) : 'Username must be 3 to 32 characters: letters, numbers, dot, underscore or hyphen.';
      if (problem) throw new Error(problem);
      user.username = name;
    }
    user.set({ is_super_admin: false, totp_on: false, totp_enc: undefined, totp_step: undefined, sessionsEndedAt: new Date() });
    await user.save();
    console.log(`"${user.username}" is a normal Admin now and logs in at /login. The Super Admin approves the first login.`);
    return;
  }
  if (reset) {
    await mongoose.connect(env.mongoUri);
    console.log(`Connected (database: ${mongoose.connection.db?.databaseName})`);
    const user = await User.findOne(username.includes('@') ? { email: username } : { username }).select('+password');
    if (!user) throw new Error(`No staff user "${username}" in this database.`);
    const pw = arg('password') || await ask('New password (min 12, a letter and a number): ');
    if (!arg('password') && (await ask('Type it again: ')) !== pw) throw new Error('The two passwords do not match.');
    const problem = passwordProblem(pw, 'staff', [username, user.name, user.email]);
    if (problem) throw new Error(problem);
    if (!user.email) {
      const email = (arg('email') || await ask('Email for forgot password (empty = skip): ')).toLowerCase();
      if (email) {
        const conflict = !isEmail(email) ? 'That email does not look right' : await credentialConflict({ email }, String(user._id));
        // a bad or taken email never blocks the password reset
        if (conflict) console.log(`Email not added: ${conflict}. The password is still reset; run --reset again to add another email.`);
        else { user.email = email; user.emailVerifiedAt = new Date(); }
      }
    }
    if (user.is_super_admin) { if (!user.email) throw new Error('A Super Admin logs in with the email: run --reset again and add one.'); user.set({ totp_on: false, totp_enc: undefined, totp_step: undefined }); }
    await LoginGuard.deleteMany({ account_id: user._id });
    user.password = pw; user.failedLogins = 0; user.lockedUntil = undefined; user.sessionsEndedAt = new Date(); user.isActive = true;
    await user.save();
    console.log(`Password reset for "${username}"${user.email ? ` (email ${user.email})` : ''}. It is unlocked and every old session is signed out.`);
    return;
  }
  if (!sup && !USERNAME_RE.test(username)) throw new Error('Username must be 3 to 32 characters: letters, numbers, dot, underscore or hyphen, starting with a letter or number.');
  const name = arg('name') || await ask('Full name: ') || username || 'Super Admin';
  const email = (arg('email') || await ask('Email (for forgot password and login codes): ')).toLowerCase();
  if (!isEmail(email)) throw new Error('An Admin needs a valid email, or they cannot reset a forgotten password.');

  let password = arg('password');
  let generated = false;
  if (!password) {
    password = await ask('Password (min 12, a letter and a number; empty = generate): ');
    if (password) {
      if ((await ask('Type it again: ')) !== password) throw new Error('The two passwords do not match.');
    } else {
      password = crypto.randomBytes(9).toString('base64url') + 'A1';
      generated = true;
    }
  }
  const problem = passwordProblem(password, 'staff', [username, name, email]);
  if (problem) throw new Error(problem);

  await mongoose.connect(env.mongoUri);
  console.log(`Connected (database: ${mongoose.connection.db?.databaseName})`);
  const conflict = await credentialConflict({ username: username || undefined, email });
  if (conflict) throw new Error(conflict);

  await User.create({ name, username: username || undefined, email, password, role: 'admin', emailVerifiedAt: new Date(), ...(sup ? { is_super_admin: true, signing_authority: true, finance: true } : {}) });
  console.log(sup ? `Created the Super Admin ${email}. Sign in on the CRM at /super: password, email code, then Google Authenticator.` : `Created CRM Admin "${username}". Sign in on the CRM with this username; the Super Admin approves the system first.`);
  if (generated) console.log(`Password (shown once, change it after signing in): ${password}`);
}

main()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

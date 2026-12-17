import { Router } from 'express';
import { handle, notFound, HttpError } from '../services/crm';
import { CodeError } from '../services/authCodes';
import { publicDoc, current } from '../services/consent';
import { documentPdf } from '../services/legalPdf';
import * as VERIFY from '../services/docVerify';
import { lookupLimiter, docCodeLimiter } from '../middleware/rateLimit';
import { human } from '../middleware/human';

/** Public legal routes (legacy/server/portal/auth.js /legal and legal/verify): the current website documents, their PDF, and the check of a signed document (page: portal /legal/verify). */
const router = Router();
const PUBLIC = ['constitution', 'web_privacy', 'web_refund', 'web_cookies', 'student_consent', 'agent_agreement'];

const h = (fn: Parameters<typeof handle>[0]) => handle(async (req, res) => { try { await fn(req, res); } catch (e) { if (e instanceof CodeError) throw new HttpError(e.status, e.message); throw e; } });
router.get('/verify', lookupLimiter, h(async (req, res) => res.json(await VERIFY.lookup(req.query.id, req.query.k))));
router.post('/verify/code', docCodeLimiter, human, h(async (req, res) => res.json(await VERIFY.sendCode(req, req.body ?? {}))));
router.post('/verify/confirm', lookupLimiter, h(async (req, res) => res.json(await VERIFY.confirm(req.body ?? {}))));
router.post('/verify/result', lookupLimiter, h(async (req, res) => res.json(await VERIFY.openLink(req.body?.view))));
router.post('/verify/document', lookupLimiter, h(async (req, res) => {
  const d = await VERIFY.openDocument(req.body?.view);
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename="${d.doc_code}.pdf"`);
  res.send(d.bytes);
}));
router.get('/:type.pdf', handle(async (req, res) => {
  if (!PUBLIC.includes(req.params.type)) throw notFound('Document');
  const d = await current(req.params.type);
  if (!d) throw notFound('Document');
  const agents = req.params.type === 'agent_agreement'; // read from the agent portal, whose only brand is Vernyr
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${agents ? 'Vernyr-Agent-Constitution' : `La-Europa-${req.params.type}`}-v${d.version}.pdf"`);
  res.send(await documentPdf(d, agents ? 'Vernyr' : undefined));
}));
router.get('/:type', handle(async (req, res) => {
  if (!PUBLIC.includes(req.params.type)) throw notFound('Document');
  const d = await publicDoc(req.params.type);
  if (!d) throw notFound('Document');
  res.json(d);
}));

export default router;

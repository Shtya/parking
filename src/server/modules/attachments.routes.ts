import { AttachmentKind, Role } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route, IdParams } from '../lib/route';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { can } from '../lib/permissions';

export const attachmentsRouter = createRouter();
const BASE = '/api/attachments';

/** Vercel functions accept request bodies up to 4.5 MB; Ejar copies are well below this. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

route(
  attachmentsRouter, BASE,
  {
    method: 'post', path: '/', tag: 'Attachments', summary: 'Upload the Ejar contract copy (PDF, max 4 MB)', upload: 'file',
    description: 'Returns an id to send as "ejarAttachmentId" when creating, renewing or editing a contract. Unused uploads are removed after 7 days.',
  },
  async ({ req, user }) => {
    const allowed = (await can(user, 'contracts.create')) || (await can(user, 'contracts.update')) || (await can(user, 'contracts.renew'));
    if (!allowed) throw forbidden();
    const f = req.file!;
    if (f.size > MAX_ATTACHMENT_BYTES) throw new AppError(413, 'UPLOAD_TOO_LARGE', 'The file is larger than 4 MB');
    // trust the bytes, not the extension: a PDF starts with "%PDF-"
    if (f.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('Only PDF files are accepted', undefined, 'NOT_PDF');
    const a = await prisma.contractAttachment.create({
      data: { kind: AttachmentKind.EJAR, fileName: f.originalname || 'ejar.pdf', mimeType: 'application/pdf', size: f.size, data: new Uint8Array(f.buffer), uploadedById: user.id },
      select: { id: true, fileName: true, size: true, createdAt: true },
    });
    await audit(user.id, 'UPLOAD', 'ContractAttachment', a.id, { fileName: a.fileName, size: a.size });
    return a;
  },
);

route(
  attachmentsRouter, BASE,
  {
    method: 'get', path: '/:id', tag: 'Attachments', summary: 'Open (inline) or download an attachment — needs "attachments.view" / "attachments.download"',
    params: IdParams, query: z.object({ download: z.enum(['1', '0']).optional() }),
  },
  async ({ params, query, res, user }) => {
    const download = query.download === '1';
    const a = await prisma.contractAttachment.findUnique({ where: { id: params.id } });
    if (!a) throw notFound('Attachment');
    // a file not yet linked to a contract is only visible to the person who uploaded it
    const own = !a.contractId && a.uploadedById === user.id;
    if (!own && !(await can(user, download ? 'attachments.download' : 'attachments.view'))) throw forbidden(download ? 'You are not allowed to download attachments' : 'You are not allowed to view attachments');
    await audit(user.id, download ? 'DOWNLOAD' : 'VIEW', 'ContractAttachment', a.id, { contractId: a.contractId, fileName: a.fileName });
    const name = encodeURIComponent(a.fileName);
    res.setHeader('content-disposition', `${download ? 'attachment' : 'inline'}; filename="${a.fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${name}`);
    res.setHeader('cache-control', 'private, no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.send(new Uint8Array(a.data), a.mimeType);
    return undefined;
  },
);

route(attachmentsRouter, BASE, { method: 'delete', path: '/:id', tag: 'Attachments', summary: 'Delete an attachment (admin, or the uploader before it is linked)', params: IdParams }, async ({ params, user }) => {
  const a = await prisma.contractAttachment.findUnique({ where: { id: params.id }, select: { id: true, contractId: true, uploadedById: true, kind: true } });
  if (!a) throw notFound('Attachment');
  const own = !a.contractId && a.uploadedById === user.id;
  if (!own && user.role !== Role.ADMIN) throw forbidden();
  if (a.contractId && a.kind === AttachmentKind.EJAR) throw badRequest('Replace the Ejar copy instead of deleting it (edit the contract)');
  await prisma.contractAttachment.delete({ where: { id: a.id } });
  await audit(user.id, 'DELETE', 'ContractAttachment', a.id);
  return undefined;
});

/** Daily cleanup: uploads never linked to a contract. */
export async function purgeOrphanAttachments() {
  const r = await prisma.contractAttachment.deleteMany({ where: { contractId: null, createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
  return r.count;
}

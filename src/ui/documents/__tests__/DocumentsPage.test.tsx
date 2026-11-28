/** Documents page + sheets (OWNER: ui-docs-setup-builder). Uses the shared fake backend. */
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/render';
import { createFakeBackend } from '../../../test/fakeBackend';
import { DocumentsPage } from '../../pages/DocumentsPage';
import { fakeDoc, inDays } from './fixtures';

function setup(docs = [
  fakeDoc({ title: 'Flat lease', docType: 'lease', holder: 'both', expiryDate: inDays(800) }),
  fakeDoc({ title: "Asha's passport", docType: 'passport', isIdentity: true, holder: 'A', expiryDate: inDays(12), lostOrStolenNote: 'Call the Passport Office' }),
  fakeDoc({ title: "Ben's licence", docType: 'drivingLicence', isIdentity: true, holder: 'B', expiryDate: inDays(-27), createdBy: 'B', driveOwner: 'B' }),
]) {
  const backend = createFakeBackend({ documents: docs });
  const view = renderWithProviders(<DocumentsPage />, { backend, route: '/docs' });
  return { ...view, backend };
}

describe('DocumentsPage', () => {
  it('shows Identity first, expiry badges, Open in Drive and the lost-or-stolen note, never an image', () => {
    const { container } = setup();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    expect(headings[0]).toMatch(/^Identity/);
    expect(headings.some((h) => h.startsWith('Ours'))).toBe(true);
    expect(screen.getByText('Expired 27 days ago')).toBeInTheDocument();
    expect(screen.getByText(/Expires in \d+ days/)).toBeInTheDocument();
    expect(screen.getByText('Call the Passport Office')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: /Open in Drive/ });
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.querySelector('img')).toBeNull();
  });

  it('offers Delete only on documents I created', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: "More actions for Ben's licence" }));
    expect(screen.queryByRole('menuitem', { name: /Delete/ })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: "More actions for Asha's passport" }));
    expect(await screen.findByRole('menuitem', { name: /Delete/ })).toBeInTheDocument();
  });

  it('shows the empty state with an action', () => {
    setup([]);
    expect(screen.getByText('No documents yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a document' })).toBeInTheDocument();
  });
});

describe('AddDocumentSheet', () => {
  it('identity form warns about numbers and has no number field', async () => {
    setup([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.click(await screen.findByText('ID document: paper copy, or already in Drive'));
    expect(screen.getByText('Never type the document number here.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /number/i })).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    // A number in the name is rejected.
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Passport 123456789');
    await user.click(screen.getByRole('button', { name: 'Save document' }));
    expect(await screen.findByText(/looks like it contains a number/)).toBeInTheDocument();
  });

  it('rejects a public share link with the reason and saves a normal link', async () => {
    const { backend } = setup([]);
    const create = vi.spyOn(backend.store, 'createDocument');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.click(await screen.findByText('Other document: add by link'));
    const link = screen.getByLabelText('Link');
    await user.type(link, 'https://drive.proton.me/urls/ABC123#key');
    await user.click(screen.getByRole('button', { name: 'Save document' }));
    expect((await screen.findAllByText(/public Proton share link/)).length).toBeGreaterThan(0);
    expect(create).not.toHaveBeenCalled();
    await user.clear(link);
    await user.type(link, 'https://drive.google.com/file/d/abc/view');
    await user.click(screen.getByRole('button', { name: 'Save document' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ location: 'drive', link: 'https://drive.google.com/file/d/abc/view', driveFileId: null });
  });

  it('upload: asks for the Drive token inside the tap, shares the folder, uploads with appProperties, then adds the renewal to-do', async () => {
    // A phone (coarse pointer): the expiry is the native date field.
    const realMatch = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...realMatch(q), matches: q.includes('pointer: coarse') })) as typeof window.matchMedia;
    onTestFinished(() => { window.matchMedia = realMatch; });
    const { backend } = setup([]);
    const getToken = vi.spyOn(backend.tokens, 'getToken');
    const share = vi.spyOn(backend.drive, 'shareWithReader');
    const upload = vi.spyOn(backend.drive, 'upload');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.click(await screen.findByText('ID document: upload to my IDs folder'));
    fireEvent.change(screen.getByLabelText('Expiry date (optional)'), { target: { value: '2031-04-02' } });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['scan'], 'scan.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: 'Upload and save' }));
    // One popup for the tap: Drive plus the calendar scopes for the renewal alert.
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith('drive', { interactive: true, alsoFor: ['calendar'] });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(backend.tokens.hasToken('calendar')).toBe(true);
    expect(share).toHaveBeenCalledWith('folder-1', 'ben@example.com');
    const docsNow = await new Promise<import('../../../domain/types').DocumentRecord[]>((resolve) => {
      const un = backend.store.watchDocuments((d) => resolve(d));
      un();
    });
    const created = docsNow[0]!;
    expect(upload.mock.calls[0]![1].appProperties).toEqual({ hdDocId: created.id, hdType: 'passport', hdHolder: 'A' });
    expect(upload.mock.calls[0]![1].name).toBe('Asha – Passport – ' + new Date().getFullYear());
    await waitFor(async () => {
      const docs = await new Promise<import('../../../domain/types').DocumentRecord[]>((resolve) => { const un = backend.store.watchDocuments((d) => resolve(d)); un(); });
      expect(docs[0]).toMatchObject({ driveFileId: expect.any(String), expiryDate: '2031-04-02', driveOwner: 'A', location: 'drive' });
      expect(docs[0]!.renewalTaskId).toEqual(expect.any(String));
    });
  });

  it('upload failure shows the storage-full state and can be cancelled (removes the half-made record)', async () => {
    const { backend } = setup([]);
    const { GoogleApiError } = await import('../../../services/google/errors');
    vi.spyOn(backend.drive, 'upload').mockRejectedValue(new GoogleApiError(403, 'quota', 'storageQuotaExceeded'));
    const softDelete = vi.spyOn(backend.store, 'softDeleteDocument');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.click(await screen.findByText('Other document: upload to Drive'));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['x'], 'lease.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: 'Upload and save' }));
    const title = await screen.findByText('Your Google storage is full');
    const alert = title.closest('[role="alert"]') as HTMLElement;
    await act(async () => { await user.click(within(alert).getByRole('button', { name: 'Cancel and remove' })); });
    await waitFor(() => expect(softDelete).toHaveBeenCalledTimes(1));
  });
});

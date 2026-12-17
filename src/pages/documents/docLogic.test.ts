import { describe, expect, it } from 'vitest';
import { cleanRename, guessCategory, kindOf, previewOf, problemWith, shouldShrink, sizeText, whoOpens } from './docLogic';

const CATS = ['cat-identity', 'cat-address', 'cat-income', 'cat-signed', 'cat-statements', 'cat-photos', 'cat-other'].map((id) => ({ id, name: id }));
const SET = { types: ['pdf', 'jpg', 'png', 'webp', 'docx', 'xlsx', 'csv', 'txt'], maxFileMb: 5, shrinkPhotos: true };
const MB = 1024 * 1024;

describe('documents: before a file goes up', () => {
  it('knows a file by its name', () => {
    expect(kindOf('Scan.JPEG')).toBe('jpg');
    expect(kindOf('report.docx')).toBe('docx');
    expect(kindOf('macro.xlsm')).toBeNull();
    expect(kindOf('noext')).toBeNull();
  });

  it('gives the same messages the design shows', () => {
    expect(problemWith({ name: 'statement-viewer.exe', size: 2 * MB }, SET, 40 * MB)).toBe('“statement-viewer.exe” can’t be added: .exe files aren’t allowed. Allowed: PDF, JPG, PNG, WebP, Word, Excel, CSV and text.');
    expect(problemWith({ name: 'Loan agreement full scan.pdf', size: 12 * MB }, SET, 40 * MB)).toBe('“Loan agreement full scan.pdf” is 12 MB. The largest file allowed is 5 MB.');
    expect(problemWith({ name: 'a.pdf', size: 2 * MB }, SET, MB)).toMatch(/There isn’t room for “a.pdf”: the bank has 1.0 MB/);
    expect(problemWith({ name: 'a.png', size: 1000 }, { ...SET, types: ['pdf'] }, MB)).toMatch(/doesn’t allow PNG files. Allowed: PDF\./);
    expect(problemWith({ name: 'Salary slip.pdf', size: 640 * 1024 }, SET, 40 * MB)).toBeNull();
  });

  it('shrinks only large photos, and only when the bank says so', () => {
    expect(shouldShrink({ name: 'IMG_1.jpg', size: 4.2 * MB }, SET)).toBe(true);
    expect(shouldShrink({ name: 'IMG_1.jpg', size: 400 * 1024 }, SET)).toBe(false);
    expect(shouldShrink({ name: 'scan.pdf', size: 4.2 * MB }, SET)).toBe(false);
    expect(shouldShrink({ name: 'IMG_1.jpg', size: 4.2 * MB }, { shrinkPhotos: false })).toBe(false);
  });

  it('guesses a category from the name, among the ones the record offers', () => {
    expect(guessCategory('IMG_20261214_PAN.jpg', CATS)).toBe('cat-identity');
    expect(guessCategory('Salary slip December.pdf', CATS)).toBe('cat-income');
    expect(guessCategory('Electricity bill Nov.pdf', CATS)).toBe('cat-address');
    expect(guessCategory('account-opening-form-signed.pdf', CATS)).toBe('cat-signed');
    expect(guessCategory('random.pdf', CATS)).toBe('cat-other');
    // A product record offers no Identity proof.
    expect(guessCategory('PAN card.png', CATS.filter((c) => c.id !== 'cat-identity'))).toBe('cat-other');
    expect(guessCategory('Valuation report.pdf', [...CATS, { id: 'cat-x', name: 'Valuation report' }])).toBe('cat-x');
  });

  it('sizes, previews, who opens, and renames', () => {
    expect(sizeText(640 * 1024)).toBe('640 KB');
    expect(sizeText(4.2 * MB)).toBe('4.2 MB');
    expect(sizeText(12 * MB)).toBe('12 MB');
    expect(sizeText(10)).toBe('1 KB');
    expect(previewOf({ name: 'a.png', mime: 'image/png', nameOnly: false })).toBe('image');
    expect(previewOf({ name: 'a.pdf', mime: 'application/pdf', nameOnly: false })).toBe('pdf');
    expect(previewOf({ name: 'a.csv', mime: 'text/csv', nameOnly: false })).toBe('text');
    expect(previewOf({ name: 'a.docx', mime: '', nameOnly: false })).toBe('none');
    expect(previewOf({ name: 'a.png', mime: '', nameOnly: true })).toBe('gone');
    expect(whoOpens({ restricted: false, roleNames: [] })).toBe('Everyone who can open the record');
    expect(whoOpens({ restricted: true, roleNames: ['Admin', 'Sales Rep'] })).toBe('Admin and Sales Rep, and whoever added it');
    expect(cleanRename('  Rate  card ', 'x.pdf')).toBe('Rate card.pdf');
    expect(cleanRename('Rate/card.pdf', 'x.pdf')).toBe('Rate card.pdf');
    expect(cleanRename('   ', 'x.pdf')).toBe('');
  });
});

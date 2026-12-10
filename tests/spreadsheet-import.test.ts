import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  MAX_SPREADSHEET_FILE_BYTES,
  MAX_SPREADSHEET_IMPORT_ROWS,
  SAMPLE_INVENTORY_TEMPLATE,
  SpreadsheetImportError,
  buildSampleWorkbookBuffer,
  normalizeSpreadsheetDate,
  parseAndValidateInventoryFile,
  parseSpreadsheetBuffer,
  validateInventoryImportRows,
  validateSpreadsheetFile,
} from '../src/lib/spreadsheet';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server';

function makeFileFromBuffer(
  buffer: ArrayBuffer | Uint8Array<ArrayBuffer> | string,
  name: string,
  type = 'application/octet-stream'
): File {
  const part: BlobPart = typeof buffer === 'string' ? buffer : buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return new File([part], name, { type });
}

describe('Spreadsheet import/export security and compatibility regressions', () => {
  let ctx: TestContext;
  let hospitalToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    const login = await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026');
    hospitalToken = login.token;
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  it('uses a patched SheetJS release (>= 0.20.2) that resolves GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'node_modules/xlsx/package.json'), 'utf8')
    ) as { version: string };
    const [major, minor, patch] = pkg.version.split('.').map(Number);
    const isPatched =
      major > 0 ||
      minor > 20 ||
      (minor === 20 && patch >= 2);
    expect(isPatched).toBe(true);
    expect(pkg.version).toBe('0.20.3');
    expect(XLSX.version).toBe('0.20.3');
  });

  it('generates and round-trip parses valid .xlsx and .xls workbooks preserving all template columns', async () => {
    const xlsxBuf = buildSampleWorkbookBuffer('xlsx');
    const xlsxBytes = new Uint8Array(xlsxBuf);
    // Valid ZIP container header PK\x03\x04
    expect(Array.from(xlsxBytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const xlsxFile = makeFileFromBuffer(
      xlsxBuf,
      'medtrust_inventory_template.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    const parsedXlsx = await parseAndValidateInventoryFile(xlsxFile, [], 'add_new');
    expect(parsedXlsx).toHaveLength(SAMPLE_INVENTORY_TEMPLATE.length);
    expect(parsedXlsx[0]).toMatchObject({
      rowIndex: 1,
      medicine_name: 'Epinephrine Injection',
      category: 'Emergency & Critical Care',
      batch_number: 'EPI-26NEW1',
      manufacturer: 'Cipla Critical Care',
      available_quantity: 120,
      minimum_required: 60,
      expiry_date: '2027-08-15',
      unit: 'Ampoules',
      errors: [],
    });
    expect(parsedXlsx[1].errors).toEqual([]);

    // Legacy binary .xls (BIFF8) compatibility
    const xlsBuf = buildSampleWorkbookBuffer('biff8');
    const xlsBytes = new Uint8Array(xlsBuf);
    expect(Array.from(xlsBytes.slice(0, 4))).toEqual([0xd0, 0xcf, 0x11, 0xe0]);

    const xlsFile = makeFileFromBuffer(xlsBuf, 'legacy_stock.xls', 'application/vnd.ms-excel');
    const parsedXls = await parseAndValidateInventoryFile(xlsFile, [], 'add_new');
    expect(parsedXls).toHaveLength(2);
    expect(parsedXls.every((row) => row.errors.length === 0)).toBe(true);
    expect(parsedXls[1].batch_number).toBe('CEF-26NEW2');
  });

  it('parses CSV files with both snake_case and Title Case headers, quoted commas, and Excel Date cells', async () => {
    const csvContent = [
      'Medicine Name,Category,Batch Number,Manufacturer,Available Quantity,Minimum Required,Expiry Date,Unit',
      '"Amoxicillin, 500mg",Antibiotics,amx-9001,"Sun Pharma, Ltd.",150,40,2027-11-30,Capsules',
    ].join('\r\n');

    const csvFile = makeFileFromBuffer(csvContent, 'inventory_title_case.csv', 'text/csv');
    const parsed = await parseAndValidateInventoryFile(csvFile, [], 'add_new');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      medicine_name: 'Amoxicillin, 500mg',
      category: 'Antibiotics',
      batch_number: 'AMX-9001',
      manufacturer: 'Sun Pharma, Ltd.',
      available_quantity: 150,
      minimum_required: 40,
      expiry_date: '2027-11-30',
      unit: 'Capsules',
      errors: [],
    });

    // Native Excel Date cell normalization to YYYY-MM-DD (local midnight preserves calendar day across timezones)
    const ws = XLSX.utils.json_to_sheet([
      {
        medicine_name: 'Insulin Glargine',
        category: 'Endocrinology',
        batch_number: 'INS-DATE-1',
        manufacturer: 'Novo Nordisk',
        available_quantity: 80,
        minimum_required: 25,
        expiry_date: new Date(2027, 9, 5),
        unit: 'Pens',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const dateBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const dateParsed = await parseAndValidateInventoryFile(
      makeFileFromBuffer(dateBuf, 'excel_dates.xlsx'),
      [],
      'add_new'
    );
    expect(dateParsed).toHaveLength(1);
    expect(dateParsed[0].expiry_date).toBe('2027-10-05');
    expect(dateParsed[0].errors).toEqual([]);
    expect(normalizeSpreadsheetDate(new Date(2027, 10, 30, 0, 0, 0, 0))).toBe('2027-11-30');
    expect(normalizeSpreadsheetDate(new Date(2028, 0, 9, 0, 0, 0, 0))).toBe('2028-01-09');
  });

  it('validates row errors, impossible dates, in-file duplicates, and add_new vs update_existing modes', () => {
    const existing = [{ medicine_name: 'Epinephrine Injection', batch_number: 'EPI-EXISTING' }];
    const rawRows: Record<string, unknown>[] = [
      {
        medicine_name: 'Epinephrine Injection',
        batch_number: 'epi-existing',
        manufacturer: 'Cipla',
        available_quantity: 50,
        minimum_required: 20,
        expiry_date: '2027-08-15',
      },
      {
        medicine_name: 'Epinephrine Injection',
        batch_number: 'EPI-EXISTING',
        manufacturer: 'Cipla',
        available_quantity: 60,
        minimum_required: 20,
        expiry_date: '2027-08-15',
      },
      {
        medicine_name: '',
        batch_number: '',
        manufacturer: '',
        available_quantity: -5,
        minimum_required: 'abc',
        expiry_date: '2027-02-31',
      },
    ];

    const addNewValidated = validateInventoryImportRows(rawRows, existing, 'add_new');
    expect(addNewValidated[0].errors).toContain('Batch already exists (switch to Update Existing to modify)');
    expect(addNewValidated[1].errors).toContain('Duplicate row in file');
    expect(addNewValidated[2].errors).toEqual([
      'Missing medicine name',
      'Missing batch number',
      'Missing manufacturer',
      'Invalid available quantity',
      'Invalid min required',
      'Invalid expiry date (use YYYY-MM-DD)',
    ]);

    const updateValidated = validateInventoryImportRows([rawRows[0]], existing, 'update_existing');
    expect(updateValidated[0].errors).toEqual([]);
  });

  it('strips prototype-pollution keys (__proto__, constructor, prototype) from parsed spreadsheet rows', () => {
    const csv = [
      '__proto__,constructor,prototype,medicine_name,batch_number,manufacturer,available_quantity,minimum_required,expiry_date',
      'polluted,evil,hacked,Paracetamol IV,PCM-SAFE1,Cipla,45,15,2027-12-01',
    ].join('\n');

    const buf = new TextEncoder().encode(csv).buffer;
    const rows = parseSpreadsheetBuffer(buf, 'proto_test.csv');
    expect(rows).toHaveLength(1);
    expect(Object.getPrototypeOf(rows[0])).toBeNull();
    expect('__proto__' in rows[0]).toBe(false);
    expect('constructor' in rows[0]).toBe(false);
    expect('prototype' in rows[0]).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(rows[0].medicine_name).toBe('Paracetamol IV');
  });

  it('rejects invalid file extensions cleanly', () => {
    for (const badName of ['inventory.pdf', 'malware.exe', 'data.json', 'notes.txt', 'sheet.html', 'stock.xlsx.exe', 'noextension']) {
      expect(() => validateSpreadsheetFile({ name: badName, size: 128 })).toThrowError(SpreadsheetImportError);
      try {
        validateSpreadsheetFile({ name: badName, size: 128 });
      } catch (err: any) {
        expect(err.code).toBe('INVALID_EXTENSION');
      }
    }
  });

  it('enforces the 2 MB file size limit and rejects empty files before parsing', () => {
    // Exact 2 MB boundary is allowed
    expect(validateSpreadsheetFile({ name: 'exact_limit.xlsx', size: MAX_SPREADSHEET_FILE_BYTES })).toBe('.xlsx');

    // 1 byte over 2 MB is rejected
    try {
      validateSpreadsheetFile({ name: 'too_large.xlsx', size: MAX_SPREADSHEET_FILE_BYTES + 1 });
      expect.unreachable('Expected oversized file to throw');
    } catch (err: any) {
      expect(err).toBeInstanceOf(SpreadsheetImportError);
      expect(err.code).toBe('FILE_TOO_LARGE');
    }

    // Empty file rejected
    try {
      validateSpreadsheetFile({ name: 'empty.csv', size: 0 });
      expect.unreachable('Expected empty file to throw');
    } catch (err: any) {
      expect(err).toBeInstanceOf(SpreadsheetImportError);
      expect(err.code).toBe('EMPTY_FILE');
    }
  });

  it('rejects malformed, corrupted, disguised binary, and header-only spreadsheets', () => {
    // Plain text renamed to .xlsx (missing ZIP header)
    const fakeXlsx = new TextEncoder().encode('medicine_name,batch_number\nFake,B1').buffer;
    expect(() => parseSpreadsheetBuffer(fakeXlsx, 'disguised.xlsx')).toThrowError(/Malformed Excel/);

    // Corrupted ZIP bytes with PK\x03\x04 prefix
    const corruptZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0xde, 0xad, 0xbe, 0xef]).buffer;
    expect(() => parseSpreadsheetBuffer(corruptZip, 'corrupt.xlsx')).toThrowError(SpreadsheetImportError);

    // PDF bytes disguised as .xls and .csv
    const fakePdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;
    expect(() => parseSpreadsheetBuffer(fakePdf, 'report.xls')).toThrowError(/Malformed Excel/);
    expect(() => parseSpreadsheetBuffer(fakePdf, 'report.csv')).toThrowError(/Malformed CSV/);

    // Binary NUL bytes disguised as .csv
    const nulCsv = new Uint8Array([0x61, 0x2c, 0x62, 0x00, 0x0a, 0x31, 0x2c, 0x32]).buffer;
    expect(() => parseSpreadsheetBuffer(nulCsv, 'binary_nul.csv')).toThrowError(/Malformed CSV/);

    // Header-only CSV with no rows
    const headerOnly = new TextEncoder().encode('medicine_name,batch_number,manufacturer\n').buffer;
    try {
      parseSpreadsheetBuffer(headerOnly, 'headers_only.csv');
      expect.unreachable('Expected header-only file to throw');
    } catch (err: any) {
      expect(err).toBeInstanceOf(SpreadsheetImportError);
      expect(err.code).toBe('EMPTY_FILE');
    }
  });

  it('enforces the 500-row cap on both client parsing and POST /api/inventory/bulk-import', async () => {
    const header = 'medicine_name,category,batch_number,manufacturer,available_quantity,minimum_required,expiry_date,unit';
    const makeRow = (i: number) =>
      `RowLimitMed ${i},Antibiotics,RLM-${i},Cipla,50,20,2027-10-01,Vials`;

    // 500 rows allowed
    const csv500 = [header, ...Array.from({ length: MAX_SPREADSHEET_IMPORT_ROWS }, (_, i) => makeRow(i + 1))].join('\n');
    const parsed500 = parseSpreadsheetBuffer(new TextEncoder().encode(csv500).buffer, 'rows_500.csv');
    expect(parsed500).toHaveLength(500);

    // 501 rows rejected client-side
    const csv501 = [header, ...Array.from({ length: MAX_SPREADSHEET_IMPORT_ROWS + 1 }, (_, i) => makeRow(i + 1))].join('\n');
    try {
      parseSpreadsheetBuffer(new TextEncoder().encode(csv501).buffer, 'rows_501.csv');
      expect.unreachable('Expected 501-row file to throw');
    } catch (err: any) {
      expect(err).toBeInstanceOf(SpreadsheetImportError);
      expect(err.code).toBe('ROW_LIMIT_EXCEEDED');
    }

    // End-to-end: valid .xlsx template rows import cleanly via POST /api/inventory/bulk-import
    const sampleRows = await parseAndValidateInventoryFile(
      makeFileFromBuffer(buildSampleWorkbookBuffer('xlsx'), 'template.xlsx'),
      [],
      'add_new'
    );
    const importRes = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: hospitalToken,
      body: {
        mode: 'add_new',
        rows: sampleRows.map((r) => ({
          medicine_name: r.medicine_name,
          category: r.category,
          batch_number: r.batch_number,
          manufacturer: r.manufacturer,
          available_quantity: Number(r.available_quantity),
          minimum_required: Number(r.minimum_required),
          expiry_date: r.expiry_date,
          unit: r.unit,
        })),
      },
    });
    expect(importRes.status).toBe(200);
    expect(importRes.data.summary.addedCount).toBe(2);
    expect(importRes.data.summary.errorCount).toBe(0);

    // End-to-end: server still rejects > 500 rows with HTTP 400
    const serverTooMany = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: hospitalToken,
      body: {
        mode: 'add_new',
        rows: Array.from({ length: 501 }, (_, i) => ({
          medicine_name: `ServerCapMed ${i}`,
          batch_number: `SCM-${i}`,
          manufacturer: 'Sun',
          available_quantity: 10,
          minimum_required: 5,
          expiry_date: '2027-10-01',
        })),
      },
    });
    expect(serverTooMany.status).toBe(400);
    expect(serverTooMany.data.error).toMatch(/500/i);
  });
});

import * as XLSX from 'xlsx';
import { downloadCsv } from './api';

export const MAX_SPREADSHEET_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_SPREADSHEET_IMPORT_ROWS = 500;
export const ALLOWED_SPREADSHEET_EXTENSIONS = ['.csv', '.xlsx', '.xls'] as const;

export type BulkImportMode = 'add_new' | 'update_existing';

export interface SampleInventoryTemplateRow {
  medicine_name: string;
  category: string;
  batch_number: string;
  manufacturer: string;
  available_quantity: number;
  minimum_required: number;
  expiry_date: string;
  unit: string;
}

export interface ParsedImportRow {
  rowIndex: number;
  medicine_name: string;
  category: string;
  batch_number: string;
  manufacturer: string;
  available_quantity: number | string;
  minimum_required: number | string;
  expiry_date: string;
  unit: string;
  errors: string[];
}

export interface ExistingInventoryKeySource {
  medicine_name: string;
  batch_number: string;
}

export const SAMPLE_INVENTORY_TEMPLATE: SampleInventoryTemplateRow[] = [
  {
    medicine_name: 'Epinephrine Injection',
    category: 'Emergency & Critical Care',
    batch_number: 'EPI-26NEW1',
    manufacturer: 'Cipla Critical Care',
    available_quantity: 120,
    minimum_required: 60,
    expiry_date: '2027-08-15',
    unit: 'Ampoules',
  },
  {
    medicine_name: 'Ceftriaxone IV',
    category: 'Antibiotics',
    batch_number: 'CEF-26NEW2',
    manufacturer: 'Sun Pharma',
    available_quantity: 180,
    minimum_required: 90,
    expiry_date: '2027-06-30',
    unit: 'Vials',
  },
];

const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class SpreadsheetImportError extends Error {
  code: 'INVALID_EXTENSION' | 'EMPTY_FILE' | 'FILE_TOO_LARGE' | 'MALFORMED_FILE' | 'ROW_LIMIT_EXCEEDED';

  constructor(
    message: string,
    code: 'INVALID_EXTENSION' | 'EMPTY_FILE' | 'FILE_TOO_LARGE' | 'MALFORMED_FILE' | 'ROW_LIMIT_EXCEEDED'
  ) {
    super(message);
    this.name = 'SpreadsheetImportError';
    this.code = code;
  }
}

function getFileExtension(fileName: string): string {
  const trimmed = String(fileName || '').trim();
  const match = trimmed.match(/\.([a-z0-9]+)$/i);
  return match ? `.${match[1].toLowerCase()}` : '';
}

export function validateSpreadsheetFile(file: Pick<File, 'name' | 'size'>): '.csv' | '.xlsx' | '.xls' {
  const ext = getFileExtension(file.name);
  if (ext !== '.csv' && ext !== '.xlsx' && ext !== '.xls') {
    throw new SpreadsheetImportError(
      'Unsupported file format. Please upload a .csv, .xlsx, or .xls file.',
      'INVALID_EXTENSION'
    );
  }
  if (file.size <= 0) {
    throw new SpreadsheetImportError(
      'The uploaded file is empty. Please upload a valid CSV or Excel file.',
      'EMPTY_FILE'
    );
  }
  if (file.size > MAX_SPREADSHEET_FILE_BYTES) {
    throw new SpreadsheetImportError(
      'File exceeds the 2 MB upload limit. Split large inventories into smaller batches.',
      'FILE_TOO_LARGE'
    );
  }
  return ext;
}

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function validateFileSignature(bytes: Uint8Array, ext: '.csv' | '.xlsx' | '.xls'): void {
  if (bytes.byteLength === 0) {
    throw new SpreadsheetImportError(
      'The uploaded file is empty. Please upload a valid CSV or Excel file.',
      'EMPTY_FILE'
    );
  }
  if (bytes.byteLength > MAX_SPREADSHEET_FILE_BYTES) {
    throw new SpreadsheetImportError(
      'File exceeds the 2 MB upload limit. Split large inventories into smaller batches.',
      'FILE_TOO_LARGE'
    );
  }

  const isZip =
    hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) || hasPrefix(bytes, [0x50, 0x4b, 0x05, 0x06]);
  const isOle2 = hasPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const isPdf = hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46]); // %PDF
  const isPng = hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47]); // PNG
  const isElfOrMz = hasPrefix(bytes, [0x7f, 0x45, 0x4c, 0x46]) || hasPrefix(bytes, [0x4d, 0x5a]);

  if (ext === '.xlsx') {
    if (!isZip) {
      throw new SpreadsheetImportError(
        'Malformed Excel (.xlsx) file. Please upload a valid .xlsx workbook.',
        'MALFORMED_FILE'
      );
    }
    return;
  }

  if (ext === '.xls') {
    // Accept OLE2 BIFF8 (.xls), older BIFF2-4 records, or SpreadsheetML/HTML-exported .xls files
    const isBiff =
      hasPrefix(bytes, [0x09, 0x00]) ||
      hasPrefix(bytes, [0x09, 0x02]) ||
      hasPrefix(bytes, [0x09, 0x04]) ||
      hasPrefix(bytes, [0x09, 0x08]);
    let offset = 0;
    if (hasPrefix(bytes, [0xef, 0xbb, 0xbf])) offset = 3;
    while (offset < Math.min(bytes.length, 32) && (bytes[offset] === 0x20 || bytes[offset] === 0x09 || bytes[offset] === 0x0d || bytes[offset] === 0x0a)) {
      offset++;
    }
    const isXmlOrHtml = offset < bytes.length && bytes[offset] === 0x3c; // '<'

    if (isPdf || isPng || isElfOrMz || (!isOle2 && !isBiff && !isXmlOrHtml)) {
      throw new SpreadsheetImportError(
        'Malformed Excel (.xls) file. Please upload a valid .xls, .xlsx, or .csv file.',
        'MALFORMED_FILE'
      );
    }
    return;
  }

  // .csv validation: reject binary signatures and NUL bytes
  if (isZip || isOle2 || isPdf || isPng || isElfOrMz) {
    throw new SpreadsheetImportError(
      'Malformed CSV file. The uploaded file appears to be binary rather than plain CSV text.',
      'MALFORMED_FILE'
    );
  }
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0x00) {
      throw new SpreadsheetImportError(
        'Malformed CSV file. Please upload a valid UTF-8 CSV spreadsheet.',
        'MALFORMED_FILE'
      );
    }
  }
}

function sanitizeParsedRow(row: Record<string, unknown>): Record<string, unknown> {
  const safeRow: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(row)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || DANGEROUS_OBJECT_KEYS.has(trimmedKey)) continue;
    safeRow[trimmedKey] = row[key];
  }
  return safeRow;
}

export function normalizeSpreadsheetDate(value: unknown): string {
  if (value instanceof Date && !isNaN(value.getTime())) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value ?? '').trim();
}

function isValidIsoDateString(dateStr: string): boolean {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    !isNaN(d.getTime()) &&
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer, fileName: string): Record<string, unknown>[] {
  const ext = validateSpreadsheetFile({ name: fileName, size: buffer.byteLength });
  const bytes = new Uint8Array(buffer);
  validateFileSignature(bytes, ext);

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, {
      type: 'array',
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
    });
  } catch {
    throw new SpreadsheetImportError(
      'Could not parse file. Please upload a valid CSV or Excel (.xlsx, .xls) file.',
      'MALFORMED_FILE'
    );
  }

  if (!wb || !Array.isArray(wb.SheetNames) || wb.SheetNames.length === 0) {
    throw new SpreadsheetImportError(
      'No worksheet found in the uploaded file.',
      'MALFORMED_FILE'
    );
  }

  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) {
    throw new SpreadsheetImportError(
      'Could not read the first worksheet from the uploaded file.',
      'MALFORMED_FILE'
    );
  }

  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  if (rawRows.length === 0) {
    throw new SpreadsheetImportError(
      'No inventory rows found in the uploaded file.',
      'EMPTY_FILE'
    );
  }

  if (rawRows.length > MAX_SPREADSHEET_IMPORT_ROWS) {
    throw new SpreadsheetImportError(
      `File contains ${rawRows.length} rows, exceeding the ${MAX_SPREADSHEET_IMPORT_ROWS}-row import limit. Split large inventories into smaller batches.`,
      'ROW_LIMIT_EXCEEDED'
    );
  }

  return rawRows.map(sanitizeParsedRow);
}

export function validateInventoryImportRows(
  rawRows: Record<string, unknown>[],
  existingInventory: ExistingInventoryKeySource[],
  importMode: BulkImportMode
): ParsedImportRow[] {
  const seenKeys = new Set<string>();
  const existingKeys = new Set(
    existingInventory.map((i) => `${i.medicine_name.toLowerCase()}::${i.batch_number.toUpperCase()}`)
  );

  return rawRows.map((raw, idx) => {
    const medicine_name = String(raw.medicine_name || raw['Medicine Name'] || '').trim();
    const category = String(raw.category || raw['Category'] || 'Emergency & Critical Care').trim();
    const batch_number = String(raw.batch_number || raw['Batch Number'] || '').trim().toUpperCase();
    const manufacturer = String(raw.manufacturer || raw['Manufacturer'] || '').trim();
    const rawAvailable = raw.available_quantity ?? raw['Available Quantity'] ?? '';
    const rawMinimum = raw.minimum_required ?? raw['Minimum Required'] ?? '';
    const available_quantity: number | string =
      typeof rawAvailable === 'number' || typeof rawAvailable === 'string'
        ? rawAvailable
        : String(rawAvailable ?? '');
    const minimum_required: number | string =
      typeof rawMinimum === 'number' || typeof rawMinimum === 'string'
        ? rawMinimum
        : String(rawMinimum ?? '');
    const expiry_date = normalizeSpreadsheetDate(raw.expiry_date ?? raw['Expiry Date'] ?? '');
    const unit = String(raw.unit || raw['Unit'] || 'Units').trim();

    const errs: string[] = [];
    if (!medicine_name) errs.push('Missing medicine name');
    if (!batch_number) errs.push('Missing batch number');
    if (!manufacturer) errs.push('Missing manufacturer');

    const qNum = Number(available_quantity);
    const mNum = Number(minimum_required);
    if (String(available_quantity).trim() === '' || !Number.isFinite(qNum) || qNum < 0) {
      errs.push('Invalid available quantity');
    }
    if (String(minimum_required).trim() === '' || !Number.isFinite(mNum) || mNum < 0) {
      errs.push('Invalid min required');
    }
    if (!isValidIsoDateString(expiry_date)) {
      errs.push('Invalid expiry date (use YYYY-MM-DD)');
    }

    const key = `${medicine_name.toLowerCase()}::${batch_number}`;
    if (medicine_name && batch_number) {
      if (seenKeys.has(key)) errs.push('Duplicate row in file');
      seenKeys.add(key);
      if (importMode === 'add_new' && existingKeys.has(key)) {
        errs.push('Batch already exists (switch to Update Existing to modify)');
      }
    }

    return {
      rowIndex: idx + 1,
      medicine_name,
      category,
      batch_number,
      manufacturer,
      available_quantity,
      minimum_required,
      expiry_date,
      unit,
      errors: errs,
    };
  });
}

export async function parseAndValidateInventoryFile(
  file: File,
  existingInventory: ExistingInventoryKeySource[],
  importMode: BulkImportMode
): Promise<ParsedImportRow[]> {
  validateSpreadsheetFile(file);
  const buffer = await file.arrayBuffer();
  const rawRows = parseSpreadsheetBuffer(buffer, file.name);
  return validateInventoryImportRows(rawRows, existingInventory, importMode);
}

export function buildSampleWorkbookBuffer(bookType: 'xlsx' | 'biff8' = 'xlsx'): ArrayBuffer {
  const ws = XLSX.utils.json_to_sheet(SAMPLE_INVENTORY_TEMPLATE);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
  return XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer;
}

export function downloadSampleInventoryTemplate(format: 'csv' | 'xlsx'): void {
  if (format === 'csv') {
    downloadCsv(
      'medtrust_inventory_template.csv',
      Object.keys(SAMPLE_INVENTORY_TEMPLATE[0]),
      SAMPLE_INVENTORY_TEMPLATE.map((r) => Object.values(r))
    );
    return;
  }

  const ws = XLSX.utils.json_to_sheet(SAMPLE_INVENTORY_TEMPLATE);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
  XLSX.writeFile(wb, 'medtrust_inventory_template.xlsx');
}

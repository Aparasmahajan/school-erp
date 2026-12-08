import { describe, expect, it } from 'vitest';
import {
  guessMapping,
  parseDayFirstDate,
  parseDelimited,
  parseGender,
  sectionKey,
  splitSection,
  toImportRows,
  IMPORT_TEMPLATE_CSV,
} from '../src/studentImport';

describe('parseDelimited', () => {
  it('reads CSV with quotes, embedded commas, line breaks, a BOM and CRLF', () => {
    const csv = '﻿Name,Address\r\n"Sharma, Aarav","Flat 2\nMG Road"\r\n\r\n"Say ""hi""",x\r\n';
    const { rows, lines } = parseDelimited(csv);
    expect(rows).toEqual([
      ['Name', 'Address'],
      ['Sharma, Aarav', 'Flat 2\nMG Road'],
      ['Say "hi"', 'x'],
    ]);
    // Blank row dropped; line numbers still match the file.
    expect(lines).toEqual([1, 2, 5]);
  });

  it('reads tab-separated text pasted from Google Sheets', () => {
    const { rows } = parseDelimited('Adm no\tName\n101\tAarav Sharma\n102\tDiya Rao');
    expect(rows).toEqual([['Adm no', 'Name'], ['101', 'Aarav Sharma'], ['102', 'Diya Rao']]);
  });

  it('reads semicolon CSV (European Excel)', () => {
    expect(parseDelimited('a;b\n1;2').rows).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('guessMapping', () => {
  it('recognises common headings and ignores unknown or repeated ones', () => {
    expect(guessMapping(['Adm. No.', 'Student Name', 'Class', 'Section Name', 'Father Name', 'Mobile', 'Blood group', 'Name'])).toEqual([
      'admissionNo', 'name', 'className', 'sectionName', 'fatherName', 'guardianPhone', null, null,
    ]);
  });

  it('understands every column of its own template', () => {
    const header = parseDelimited(IMPORT_TEMPLATE_CSV).rows[0]!;
    expect(guessMapping(header).every(Boolean)).toBe(true);
  });

  it('builds rows by field with file line numbers', () => {
    const parsed = parseDelimited('Adm no,Name,Junk\n101,Aarav,x\n');
    expect(toImportRows(parsed, guessMapping(parsed.rows[0]!))).toEqual([{ line: 2, values: { admissionNo: '101', name: 'Aarav' } }]);
  });
});

describe('sections, dates and gender', () => {
  it('matches the ways schools write a class and section', () => {
    const want = sectionKey('Class 7', 'B');
    for (const text of ['7-B', '7 B', '7B', 'VII-B', 'Class 7 - B', 'std 7/b', 'vii b']) {
      const parts = splitSection(text);
      expect(parts, text).not.toBeNull();
      expect(sectionKey(parts!.className, parts!.sectionName), text).toBe(want);
    }
    expect(sectionKey('Nursery', 'A')).toBe(sectionKey('nursery', 'a'));
    expect(splitSection('7')).toBeNull();
  });

  it('reads dates day first and refuses guesses', () => {
    expect(parseDayFirstDate('25/03/2014')).toBe('2014-03-25');
    expect(parseDayFirstDate('5.3.2014')).toBe('2014-03-05');
    expect(parseDayFirstDate('2014-03-25')).toBe('2014-03-25');
    expect(parseDayFirstDate('03/25/2014')).toBeNull(); // month first
    expect(parseDayFirstDate('25/03/14')).toBeNull(); // two-digit year
    expect(parseDayFirstDate('31/02/2014')).toBeNull();
  });

  it('reads gender words', () => {
    expect(['Male', 'girl', 'F', 'other', ''].map(parseGender)).toEqual(['M', 'F', 'F', 'O', '']);
    expect(parseGender('x')).toBeNull();
  });
});

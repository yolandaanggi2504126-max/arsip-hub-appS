import {
  buildAll250SeedLetters,
  buildSeedPdfLinesForLetter,
} from '../data/seedLetters';
import type {LetterRecord} from '../types';

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function buildValidPdfBytes(lines: string[]): Uint8Array {
  const contentOps = [
    'BT',
    '/F1 15 Tf',
    '56 760 Td',
    `(${escapePdfText(lines[0] || 'ARSIPHUB DOKUMEN')}) Tj`,
    '/F1 10 Tf',
    '0 -24 Td',
  ];

  for (let i = 1; i < lines.length; i++) {
    contentOps.push(`(${escapePdfText(lines[i])}) Tj`);
    contentOps.push('0 -18 Td');
  }
  contentOps.push('ET');
  const streamBody = contentOps.join('\n');

  const encoder = new TextEncoder();
  const streamByteLen = encoder.encode(streamBody).byteLength;

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(encoder.encode(pdf).byteLength);
    pdf += obj;
  }
  const xrefPos = encoder.encode(pdf).byteLength;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return encoder.encode(pdf);
}

export function generatePdfBufferForLetter(letter: LetterRecord): ArrayBuffer {
  const bytes = buildValidPdfBytes(buildSeedPdfLinesForLetter(letter));
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function wrapLetterContentLines(
  letter: Pick<
    LetterRecord,
    | 'jenis'
    | 'nomorSurat'
    | 'tanggalSurat'
    | 'asalTujuan'
    | 'sifat'
    | 'perihal'
    | 'tahunMulai'
    | 'tahunMusnah'
  >,
  isiSurat: string,
): string[] {
  const header =
    letter.jenis === 'masuk'
      ? 'ARSIPHUB - SURAT MASUK DIGITAL'
      : 'ARSIPHUB - SURAT KELUAR RESMI';
  const wrappedBody = isiSurat
    .split(/\r?\n/)
    .flatMap((paragraph) => {
      const words = paragraph.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) return [' '];
      const out: string[] = [];
      let line = '';
      for (const w of words) {
        if ((line + ' ' + w).trim().length > 76) {
          out.push(line.trim());
          line = w;
        } else {
          line = `${line} ${w}`.trim();
        }
      }
      if (line) out.push(line);
      return out;
    })
    .slice(0, 26);

  return [
    header,
    `Nomor Surat   : ${letter.nomorSurat}`,
    `Tanggal       : ${letter.tanggalSurat}`,
    `${letter.jenis === 'masuk' ? 'Asal Surat' : 'Tujuan'}        : ${letter.asalTujuan}`,
    `Sifat         : ${letter.sifat}`,
    `Perihal       : ${letter.perihal}`,
    '----------------------------------------------------------------',
    ...wrappedBody,
    '----------------------------------------------------------------',
    `Retensi Arsip : ${letter.tahunMulai} - ${letter.tahunMusnah}`,
  ];
}

export interface SeedItemWithPdf {
  letter: LetterRecord;
  pdfBuffer: ArrayBuffer;
}

export function buildStandaloneSeedLetters(): LetterRecord[] {
  return buildAll250SeedLetters();
}

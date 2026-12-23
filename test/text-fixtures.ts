import JSZip from 'jszip';

export function pdf() {
  const lines = ['%PDF-1.4'];
  const locations: number[] = [];
  const definitions = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[6, 7].map(
      (id) =>
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' +
        id +
        ' 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    ),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...['Introduction', 'LAST PAGE 974'].map((t) => {
      const stream = 'BT /F1 18 Tf 40 700 Td (' + t + ') Tj ET\n';
      return '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream';
    }),
  ];
  for (const [i, d] of definitions.entries()) {
    locations.push(lines.join('\n').length + 1);
    lines.push(i + 1 + ' 0 obj', d, 'endobj');
  }
  const start = lines.join('\n').length + 1;
  lines.push(
    'xref',
    '0 8',
    '0000000000 65535 f ',
    ...locations.map((n) => String(n).padStart(10, '0') + ' 00000 n '),
    'trailer',
    '<< /Root 1 0 R /Size 8 >>',
    'startxref',
    String(start),
    '%%EOF',
  );
  return Buffer.from(lines.join('\n'));
}

export async function docx() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>设计思考</w:t></w:r></w:p><w:p><w:r><w:t>最后一条：保留决策历史。</w:t></w:r></w:p></w:body></w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

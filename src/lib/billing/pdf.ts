/**
 * A deliberately tiny PDF writer: one A4 page, the standard Helvetica fonts,
 * text, filled rectangles and lines. A bill is a handful of text lines; a PDF
 * library would be the largest dependency in the app.
 */

type RGB = [number, number, number];

interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: RGB;
  align?: "left" | "right" | "center";
}

// Approximate Helvetica advance widths (per 1000 em) for alignment.
const NARROW = new Set("iljtfI.,:;'!|()[] ".split(""));
const WIDE = new Set("mwMW@%".split(""));
function textWidth(s: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of s) w += NARROW.has(ch) ? 280 : WIDE.has(ch) ? 830 : /[A-Z0-9]/.test(ch) ? 640 : 540;
  return (w * size * (bold ? 1.06 : 1)) / 1000;
}

/** WinAnsi-safe: replace typographic characters, drop the rest. */
function sanitise(s: string): string {
  return s
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const rgb = (c: RGB) => c.map((v) => f(v / 255)).join(" ");

export class PdfPage {
  readonly width = 595.28;
  readonly height = 841.89;
  private ops: string[] = [];

  text(x: number, y: number, s: string, o: TextOpts = {}) {
    const size = o.size ?? 10;
    const bold = o.bold ?? false;
    let tx = x;
    if (o.align === "right") tx = x - textWidth(s, size, bold);
    if (o.align === "center") tx = x - textWidth(s, size, bold) / 2;
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${f(size)} Tf ${rgb(o.color ?? [17, 24, 39])} rg ${f(tx)} ${f(this.height - y)} Td (${sanitise(s)}) Tj ET`);
    return this;
  }

  rect(x: number, y: number, w: number, h: number, fill: RGB) {
    this.ops.push(`${rgb(fill)} rg ${f(x)} ${f(this.height - y - h)} ${f(w)} ${f(h)} re f`);
    return this;
  }

  line(x1: number, y1: number, x2: number, y2: number, color: RGB = [209, 213, 219], width = 0.75) {
    this.ops.push(`${rgb(color)} RG ${f(width)} w ${f(x1)} ${f(this.height - y1)} m ${f(x2)} ${f(this.height - y2)} l S`);
    return this;
  }

  toBytes(title: string): Uint8Array {
    const content = this.ops.join("\n");
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(this.width)} ${f(this.height)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      `<< /Title (${sanitise(title)}) /Producer (TechThrone) >>`,
    ];
    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // Every character is ASCII after sanitise(), so string length = byte length.
    return new TextEncoder().encode(out);
  }
}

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

// Helvetica / Helvetica-Bold advance widths (Adobe AFM, per 1000 em) for
// printable ASCII 32..126, so right- and centre-aligned text lines up exactly.
const REGULAR = "278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584".split(",").map(Number);
const BOLD = "278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584".split(",").map(Number);
function textWidth(s: string, size: number, bold: boolean): number {
  const table = bold ? BOLD : REGULAR;
  let w = 0;
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    w += code >= 32 && code <= 126 ? table[code - 32]! : 556;
  }
  return (w * size) / 1000;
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

  /** Filled rectangle with rounded corners (Bezier arcs). Optional 1px outline. */
  roundRect(x: number, y: number, w: number, h: number, r: number, fill: RGB, stroke?: RGB) {
    const k = 0.5523 * r;
    const X = (v: number) => f(v);
    const Y = (v: number) => f(this.height - v);
    const path = [
      `${X(x + r)} ${Y(y)} m`,
      `${X(x + w - r)} ${Y(y)} l`,
      `${X(x + w - r + k)} ${Y(y)} ${X(x + w)} ${Y(y + r - k)} ${X(x + w)} ${Y(y + r)} c`,
      `${X(x + w)} ${Y(y + h - r)} l`,
      `${X(x + w)} ${Y(y + h - r + k)} ${X(x + w - r + k)} ${Y(y + h)} ${X(x + w - r)} ${Y(y + h)} c`,
      `${X(x + r)} ${Y(y + h)} l`,
      `${X(x + r - k)} ${Y(y + h)} ${X(x)} ${Y(y + h - r + k)} ${X(x)} ${Y(y + h - r)} c`,
      `${X(x)} ${Y(y + r)} l`,
      `${X(x)} ${Y(y + r - k)} ${X(x + r - k)} ${Y(y)} ${X(x + r)} ${Y(y)} c h`,
    ].join(" ");
    this.ops.push(stroke ? `${rgb(fill)} rg ${rgb(stroke)} RG 0.75 w ${path} B` : `${rgb(fill)} rg ${path} f`);
    return this;
  }

  circle(cx: number, cy: number, r: number, fill: RGB) {
    const k = 0.5523 * r;
    const X = (v: number) => f(v);
    const Y = (v: number) => f(this.height - v);
    this.ops.push(
      `${rgb(fill)} rg ${X(cx + r)} ${Y(cy)} m ${X(cx + r)} ${Y(cy + k)} ${X(cx + k)} ${Y(cy + r)} ${X(cx)} ${Y(cy + r)} c ${X(cx - k)} ${Y(cy + r)} ${X(cx - r)} ${Y(cy + k)} ${X(cx - r)} ${Y(cy)} c ${X(cx - r)} ${Y(cy - k)} ${X(cx - k)} ${Y(cy - r)} ${X(cx)} ${Y(cy - r)} c ${X(cx + k)} ${Y(cy - r)} ${X(cx + r)} ${Y(cy - k)} ${X(cx + r)} ${Y(cy)} c f`,
    );
    return this;
  }

  /** Stroked polyline with round caps and joins. */
  polyline(points: [number, number][], color: RGB, width: number, close = false) {
    const [first, ...rest] = points;
    if (!first) return this;
    const segs = [`${f(first[0])} ${f(this.height - first[1])} m`, ...rest.map(([x, y]) => `${f(x)} ${f(this.height - y)} l`)].join(" ");
    this.ops.push(`${rgb(color)} RG ${f(width)} w 1 J 1 j ${segs} ${close ? "h " : ""}S`);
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

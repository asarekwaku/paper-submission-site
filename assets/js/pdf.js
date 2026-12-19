// Generates the downloadable abstract PDF from the structured (authoritative) text.
let jsPDFp;
const lib = () => (jsPDFp ??= import("https://esm.sh/jspdf@2.5.2").then((m) => m.jsPDF));

const STATUS = { undergraduate: "Undergraduate", masters: "Master's", doctoral: "Doctoral" };

export async function abstractPdf(c, { trackName = "", conference = "Mid-Atlantic Student Transportation Conference 2027" } = {}) {
  const jsPDF = await lib();
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 64, maxW = W - 2 * M;
  let y = M;
  const ensure = (h) => { if (y + h > H - M) { doc.addPage(); y = M; } };
  const text = (s, size = 11, style = "normal", color = [20, 26, 43], gap = 4) => {
    doc.setFont("times", style); doc.setFontSize(size); doc.setTextColor(...color);
    for (const line of doc.splitTextToSize(String(s || ""), maxW)) { ensure(size + gap); doc.text(line, M, y); y += size + gap; }
  };
  doc.setFillColor(14, 26, 43); doc.rect(0, 0, W, 6, "F");
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90, 100, 120);
  doc.text(`${conference.toUpperCase()}`, M, y - 20);
  doc.text(`${c.ref || "DRAFT"} · version ${c.version ?? "—"}`, W - M, y - 20, { align: "right" });
  text(c.title, 17, "bold", [14, 26, 43], 5); y += 4;
  if (c.authors?.length) {
    const nm = (a) => [a.first_name, a.surname].filter(Boolean).join(" ") || a.name || "";
    text(c.authors.map((a, i) => `${nm(a)}${i === c.corresponding ? "*" : ""}${a.presenter ? " (presenter)" : a.affiliation ? ` (${a.affiliation})` : ""}`).join("; ")
      + (c.copresenter ? `; co-presenter ${nm(c.copresenter)}` : "") + (Number.isInteger(c.corresponding) ? "   (* corresponding author)" : ""), 10.5, "normal", [50, 60, 80]);
  }
  y += 6;
  const meta = [
    ["Presenting", !c.authors?.some((a) => a.presenter) && c.presenter_name && `${c.presenter_name}${c.student_status ? `, ${STATUS[c.student_status] || c.student_status}` : ""}`],
    ["Advisor", c.advisor],
    ["Primary track", trackName || c.track_name],
    ["Secondary topic", c.secondary_topic],
    ["Status of work", c.ongoing ? "Ongoing research — preliminary results" : null],
    ["Words", c.word_count],
  ].filter(([, v]) => v);
  doc.setFontSize(9.5);
  for (const [k, v] of meta) {
    ensure(14);
    doc.setFont("helvetica", "bold"); doc.setTextColor(90, 100, 120); doc.text(k.toUpperCase(), M, y);
    doc.setFont("helvetica", "normal"); doc.setTextColor(20, 26, 43);
    doc.text(doc.splitTextToSize(String(v), maxW - 120)[0], M + 120, y); y += 14;
  }
  y += 8; doc.setDrawColor(200, 205, 215); doc.line(M, y, W - M, y); y += 20;
  for (const p of String(c.abstract || "").split(/\n{2,}/)) { text(p.replace(/\s*\n\s*/g, " "), 11.5, "normal", [20, 26, 43], 5); y += 6; }
  return doc;
}

export const pdfName = (c) => `${c.ref || "draft"}_v${c.version ?? 0}.pdf`.replace(/[^\w.-]/g, "_");

export async function downloadAbstract(c, opts) {
  const doc = await abstractPdf(c, opts);
  doc.save(pdfName(c));
}

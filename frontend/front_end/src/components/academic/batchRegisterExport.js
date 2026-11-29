import { formatBatchLabel } from "../../utils/batchLabel.js";
import { buildRegisterRows } from "./batchRegisterUtils.js";

function csvCell(value) {
  const text = String(value ?? "");
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
}

export function registerCsv(data) {
  const rows = buildRegisterRows(data.students, data.dates, data.records);
  const header = ["#", "Student", "Student ID", ...data.dates.map((date) => data.month.key + "-" + String(date.day).padStart(2, "0")), "Present", "Absent", "Late"];
  const lines = [header, ...rows.map((student, index) => [
    index + 1, student.name, student.student_number,
    ...student.cells.map((cell) => cell.mark),
    student.counts.present, student.counts.absent, student.counts.late,
  ])];
  return "\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function filename(data, extension) {
  return "batch-" + data.batch.id + "-attendance-" + data.month.key + "." + extension;
}

export function downloadRegisterCsv(data) {
  saveBlob(new Blob([registerCsv(data)], { type: "text/csv;charset=utf-8" }), filename(data, "csv"));
}

function text(context, value, x, y, width, size = 7, bold = false, align = "left", color = "#17243b") {
  const content = String(value ?? "");
  const rtl = /[\u0590-\u08ff]/u.test(content);
  context.font = (bold ? "bold " : "") + size + "px Arial, sans-serif";
  context.fillStyle = color;
  context.textBaseline = "middle";
  context.direction = rtl ? "rtl" : "ltr";
  context.textAlign = align === "left" && rtl ? "right" : align;
  const position = align === "center" ? x + width / 2 : align === "right" || (align === "left" && rtl) ? x + width - 2 : x + 2;
  context.fillText(content, position, y, Math.max(1, width - 4));
}

function drawPage(data, rows, pageNumber, pageCount) {
  const width = 842;
  const height = 595;
  const scale = 2.5;
  const margin = 12;
  const rowHeight = 12;
  const headerHeight = 23;
  const top = 43;
  const tableWidth = width - margin * 2;
  const dayWidth = (tableWidth - 18 - 155 - 66) / data.dates.length;
  const widths = [18, 155, ...data.dates.map(() => dayWidth), 22, 22, 22];
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  context.scale(scale, scale);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  text(context, formatBatchLabel(data.batch), margin, 18, tableWidth, 11, true);
  text(context, data.month.label + " · " + (data.calendar_type === "shamsi" ? "Shamsi" : "Gregorian") + " · " + data.students.length + " students", margin, 32, tableWidth, 8);
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = .35;

  const cell = (x, y, cellWidth, cellHeight, fill) => {
    context.fillStyle = fill;
    context.fillRect(x, y, cellWidth, cellHeight);
    context.strokeRect(x, y, cellWidth, cellHeight);
  };
  let x = margin;
  const headings = ["#", "Student", ...data.dates.map((date) => String(date.day)), "P", "A", "L"];
  headings.forEach((heading, index) => {
    cell(x, top, widths[index], headerHeight, "#f1f5f9");
    text(context, heading, x, top + (index > 1 && index < widths.length - 3 ? 8 : headerHeight / 2), widths[index], 7, true, index === 1 ? "left" : "center");
    if (index > 1 && index < widths.length - 3) text(context, data.dates[index - 2].weekday, x, top + 17, widths[index], 5.5, false, "center", "#64748b");
    x += widths[index];
  });

  const colors = { present: "#15803d", absent: "#dc2626", late: "#b45309", holiday: "#0369a1", unmarked: "#64748b" };
  rows.forEach((student, index) => {
    const y = top + headerHeight + index * rowHeight;
    const values = [student.number, student.name, ...student.cells.map((item) => item.mark), student.counts.present, student.counts.absent, student.counts.late];
    let left = margin;
    values.forEach((value, column) => {
      cell(left, y, widths[column], rowHeight, column < 2 || column >= widths.length - 3 ? "#f8fafc" : "#fff");
      const attendance = column >= 2 && column < widths.length - 3 ? student.cells[column - 2] : null;
      text(context, value, left, y + rowHeight / 2, widths[column], column === 1 ? 7.5 : 7, Boolean(attendance?.mark), column === 1 ? "left" : "center", attendance ? colors[attendance.status] : "#17243b");
      left += widths[column];
    });
  });
  text(context, "P Present · A Absent · L Late · H Holiday · blank Not marked", margin, height - 14, tableWidth - 70, 6.5, false, "left", "#475569");
  text(context, "Page " + pageNumber + " / " + pageCount, width - margin - 70, height - 14, 70, 6.5, false, "right", "#475569");
  const binary = atob(canvas.toDataURL("image/jpeg", .94).split(",")[1]);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return { bytes, width: canvas.width, height: canvas.height };
}

function encodePdf(images) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const append = (value) => {
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (number, parts) => {
    offsets[number] = length;
    append(number + " 0 obj\n");
    parts.forEach(append);
    append("\nendobj\n");
  };
  append("%PDF-1.4\n");
  object(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  object(2, ["<< /Type /Pages /Count " + images.length + " /Kids [" + images.map((_, index) => (3 + index * 3) + " 0 R").join(" ") + "] >>"]);
  images.forEach((image, index) => {
    const page = 3 + index * 3;
    object(page, ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 " + (page + 1) + " 0 R >> >> /Contents " + (page + 2) + " 0 R >>"]);
    object(page + 1, ["<< /Type /XObject /Subtype /Image /Width " + image.width + " /Height " + image.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + image.bytes.length + " >>\nstream\n", image.bytes, "\nendstream"]);
    const commands = "q\n842 0 0 595 0 0 cm\n/Im0 Do\nQ\n";
    object(page + 2, ["<< /Length " + commands.length + " >>\nstream\n" + commands + "endstream"]);
  });
  const xref = length;
  append("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
  offsets.slice(1).forEach((offset) => append(String(offset).padStart(10, "0") + " 00000 n \n"));
  append("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF");
  return new Blob(chunks, { type: "application/pdf" });
}

export async function downloadRegisterPdf(data) {
  await document.fonts?.ready;
  const rows = buildRegisterRows(data.students, data.dates, data.records).map((row, index) => ({ ...row, number: index + 1 }));
  const perPage = 41;
  const pageCount = Math.max(1, Math.ceil(rows.length / perPage));
  const images = [];
  for (let index = 0; index < pageCount; index += 1) {
    images.push(drawPage(data, rows.slice(index * perPage, (index + 1) * perPage), index + 1, pageCount));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  saveBlob(encodePdf(images), filename(data, "pdf"));
}

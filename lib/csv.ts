/** CSV files for Ops exports (trips, invoices, pilot report, audit log). Opens in Excel and Google Sheets. */
export type CsvCell = string | number | boolean | null | undefined

/** One cell: quoted when it holds a comma, quote or line break. A leading = + - @ is prefixed so a spreadsheet never runs it as a formula. */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return ""
  let text = String(value)
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n"
}

/** Saves the file in the browser. The byte-order mark makes Excel read accents (French, Kinyarwanda) correctly. */
export function downloadCsv(filename: string, header: string[], rows: CsvCell[][]) {
  const blob = new Blob(["﻿", toCsv(header, rows)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

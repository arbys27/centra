"use client";

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { AttendanceLog } from "@/lib/admin-data";
import { sectionName } from "@/lib/admin-data";

export type AttendancePdfRow = Pick<AttendanceLog, "student_number" | "full_name" | "program" | "year_section"> & {
  time_in: string | null;
};

type PdfImages = {
  header: string;
  footer: string;
  headerHeight: number;
  footerWidth: number;
  footerHeight: number;
};

function loadImage(url: string): Promise<{ source: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error(`Could not prepare official report artwork: ${url}`));
        return;
      }
      context.drawImage(image, 0, 0);
      resolve({ source: canvas.toDataURL("image/png"), width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => reject(new Error(`Could not load official report artwork: ${url}`));
    image.src = url;
  });
}

async function loadReportImages(doc: jsPDF): Promise<PdfImages> {
  const [header, footer] = await Promise.all([
    loadImage("/csc-header.png"),
    loadImage("/csc-footer.png")
  ]);
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - 24;
  const headerHeight = contentWidth * header.height / header.width;
  const footerWidth = contentWidth;
  const footerHeight = footerWidth * footer.height / footer.width;
  return { header: header.source, footer: footer.source, headerHeight, footerWidth, footerHeight };
}

function addPageHeader(doc: jsPDF, images: PdfImages, heading: string, generatedAt: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.addImage(images.header, "PNG", 12, 5, pageWidth - 24, images.headerHeight);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(17);
  doc.text(heading, pageWidth / 2, images.headerHeight + 14, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(80);
  doc.text(generatedAt, pageWidth / 2, images.headerHeight + 20, { align: "center" });
}

function addPageFooter(doc: jsPDF, images: PdfImages) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.addImage(images.footer, "PNG", 12, pageHeight - images.footerHeight - 4, images.footerWidth, images.footerHeight);
  doc.setFontSize(8);
  doc.setTextColor(90);
  doc.text(`Page ${doc.getNumberOfPages()}`, pageWidth - 12, pageHeight - images.footerHeight - 7, { align: "right" });
}

export async function makeAttendancePdf(logs: AttendancePdfRow[], heading: string, openForPrint = false) {
  const printWindow = openForPrint ? window.open("", "_blank") : null;
  if (openForPrint && !printWindow) throw new Error("Allow pop-ups to open the print preview.");

  try {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "letter" });
    const images = await loadReportImages(doc);
    const rows = [...logs].sort((a, b) => {
      const byName = sectionName(a).localeCompare(sectionName(b));
      return byName || a.full_name.localeCompare(b.full_name);
    });
    const generatedAt = `Generated ${new Intl.DateTimeFormat("en-PH", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "Asia/Manila"
    }).format(new Date())}`;
    const tableTop = images.headerHeight + 25;

    autoTable(doc, {
      startY: tableTop,
      margin: {
        left: 12,
        right: 12,
        top: tableTop,
        bottom: images.footerHeight + 12
      },
      pageBreak: "auto",
      rowPageBreak: "avoid",
      showHead: "everyPage",
      head: [["No.", "Student Number", "Name", "Program / Section", "Time In", "Signature"]],
      body: rows.map((row, index) => [
        String(index + 1),
        row.student_number,
        row.full_name,
        sectionName(row),
        row.time_in ? new Intl.DateTimeFormat("en-PH", {
          timeZone: "Asia/Manila",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true
        }).format(new Date(row.time_in)) : "",
        ""
      ]),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 8, cellPadding: 2.2, textColor: [24, 24, 24], lineColor: [190, 190, 185] },
      headStyles: { fillColor: [238, 238, 235], textColor: [35, 35, 35], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [249, 249, 247] },
      columnStyles: { 0: { cellWidth: 9 }, 1: { cellWidth: 32 }, 3: { cellWidth: 32 }, 4: { cellWidth: 23 }, 5: { cellWidth: 30 } },
      willDrawPage: () => addPageHeader(doc, images, heading, generatedAt),
      didDrawPage: () => addPageFooter(doc, images)
    });

    const safeHeading = heading.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "attendance";
    if (openForPrint && printWindow) {
      const blobUrl = URL.createObjectURL(doc.output("blob"));
      printWindow.location.href = blobUrl;
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } else {
      doc.save(`${safeHeading}-attendance.pdf`);
    }

  } catch (error) {
    printWindow?.close();
    throw error;
  }
}

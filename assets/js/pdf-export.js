(function (global) {
  'use strict';

  var EXPORT_FONT = 'helvetica';
  var EXPORT_FONT_SIZE = 11;
  var EXPORT_TEXT_COLOR = [0, 0, 0];
  var exportStyle = Object.freeze({
    EXPORT_FONT: EXPORT_FONT,
    EXPORT_FONT_SIZE: EXPORT_FONT_SIZE,
    EXPORT_TEXT_COLOR: EXPORT_TEXT_COLOR.slice()
  });

  function sanitizeExportText(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/₱\s*/g, 'PHP ')
      .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
      .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
      .replace(/\u2026/g, '...')
      .replace(/[\u00a0\u202f]/g, ' ')
      .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '')
      .replace(/[^\u0000-\u00ff\u2013\u2014\u2022\u20ac\u2122]/g, '?');
  }

  function imageData(url) {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error('Could not load PDF artwork: ' + url);
      return response.blob();
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = function () { reject(new Error('Could not read PDF artwork.')); };
        reader.readAsDataURL(blob);
      });
    });
  }

  function setTextStyle(doc, fontStyle) {
    doc.setFont(EXPORT_FONT, fontStyle || 'normal');
    doc.setFontSize(EXPORT_FONT_SIZE);
    doc.setTextColor(EXPORT_TEXT_COLOR[0], EXPORT_TEXT_COLOR[1], EXPORT_TEXT_COLOR[2]);
  }

  function drawText(doc, text, x, y, options) {
    setTextStyle(doc, options && options.fontStyle);
    doc.text(Array.isArray(text) ? text.map(sanitizeExportText) : sanitizeExportText(text), x, y, options);
  }

  function sanitizeRows(rows) {
    return rows.map(function (row) {
      return row.map(sanitizeExportText);
    });
  }

  function exportTablePdf(options) {
    options = options || {};
    if (!global.jspdf || !global.jspdf.jsPDF) {
      throw new Error('The PDF export libraries are not available.');
    }
    if (global.notify) global.notify.loading('Preparing your PDF…');
    var base = document.querySelector('meta[name="csc-base"]');
    var root = base ? base.content : '';
    return Promise.all([
      imageData(root + 'assets/img/csc-header.png'),
      imageData(root + 'assets/img/csc-footer.png'),
      imageData(root + 'assets/img/csc-logo-300.png')
    ]).then(function (artwork) {
      var doc = new global.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'legal' });
      var width = doc.internal.pageSize.getWidth();
      var height = doc.internal.pageSize.getHeight();
      var headerHeight = width * 182 / 897;
      var footerHeight = width * 264 / 965;
      var title = sanitizeExportText(options.title || '');
      var subtitle = sanitizeExportText(options.subtitle || '');
      setTextStyle(doc);
      var titleLines = doc.splitTextToSize(title, width - 24);
      var subtitleLines = subtitle ? doc.splitTextToSize(subtitle, width - 24) : [];
      var tableStart = headerHeight + 8 + (titleLines.length * 5) + (subtitleLines.length ? subtitleLines.length * 5 + 3 : 5);

      drawText(doc, titleLines, 12, headerHeight + 8, { fontStyle: 'bold' });
      if (subtitleLines.length) drawText(doc, subtitleLines, 12, headerHeight + 8 + (titleLines.length * 5) + 1);

      if (typeof doc.autoTable !== 'function') throw new Error('The PDF table plugin is not available.');
      doc.autoTable({
        head: [((options.columns || []).map(sanitizeExportText))],
        body: sanitizeRows(options.rows || []),
        theme: 'grid',
        startY: tableStart,
        margin: { top: tableStart, bottom: footerHeight + 12, left: 12, right: 12 },
        showHead: 'everyPage',
        styles: {
          font: EXPORT_FONT,
          fontStyle: 'normal',
          fontSize: EXPORT_FONT_SIZE,
          textColor: EXPORT_TEXT_COLOR,
          fillColor: [255, 255, 255],
          overflow: 'linebreak',
          cellPadding: 1.2,
          lineColor: [90, 90, 90],
          lineWidth: 0.15
        },
        headStyles: {
          font: EXPORT_FONT,
          fontStyle: 'bold',
          fontSize: EXPORT_FONT_SIZE,
          textColor: EXPORT_TEXT_COLOR,
          fillColor: [230, 230, 230],
          lineColor: [90, 90, 90],
          lineWidth: 0.15
        },
        bodyStyles: {
          font: EXPORT_FONT,
          fontStyle: 'normal',
          fontSize: EXPORT_FONT_SIZE,
          textColor: EXPORT_TEXT_COLOR,
          fillColor: [255, 255, 255]
        },
        alternateRowStyles: {
          font: EXPORT_FONT,
          fontStyle: 'normal',
          fontSize: EXPORT_FONT_SIZE,
          textColor: EXPORT_TEXT_COLOR,
          fillColor: [255, 255, 255]
        },
        footStyles: {
          font: EXPORT_FONT,
          fontStyle: 'normal',
          fontSize: EXPORT_FONT_SIZE,
          textColor: EXPORT_TEXT_COLOR,
          fillColor: [255, 255, 255]
        },
        columnStyles: options.columnStyles || {},
        tableWidth: options.tableWidth || 'auto',
        horizontalPageBreak: options.horizontalPageBreak === true,
        horizontalPageBreakRepeat: options.horizontalPageBreakRepeat || 0,
        didParseCell: function (data) {
          data.cell.styles.font = EXPORT_FONT;
          data.cell.styles.fontStyle = data.section === 'head' ? 'bold' : 'normal';
          data.cell.styles.fontSize = EXPORT_FONT_SIZE;
          data.cell.styles.textColor = EXPORT_TEXT_COLOR.slice();
          data.cell.styles.fillColor = data.section === 'head' ? [230, 230, 230] : [255, 255, 255];
        }
      });

      (options.images || []).forEach(function (image) {
        doc.addPage();
        drawText(doc, image.title || '', 12, headerHeight + 8, { fontStyle: 'bold' });
        var imageTop = headerHeight + 15;
        var imageBottom = height - footerHeight - 12;
        var imageSize = doc.getImageProperties(image.data);
        var fit = Math.min((width - 24) / imageSize.width, (imageBottom - imageTop) / imageSize.height);
        var imageWidth = imageSize.width * fit;
        var imageHeight = imageSize.height * fit;
        doc.addImage(image.data, 'PNG', (width - imageWidth) / 2, imageTop + (imageBottom - imageTop - imageHeight) / 2, imageWidth, imageHeight, undefined, 'FAST');
      });

      var pages = doc.internal.getNumberOfPages();
      var generated = sanitizeExportText(new Date().toLocaleString());
      for (var page = 1; page <= pages; page += 1) {
        doc.setPage(page);
        doc.addImage(artwork[0], 'PNG', 0, 0, width, headerHeight);
        var logoSize = headerHeight * 0.88;
        doc.addImage(artwork[2], 'PNG', 0, (headerHeight - logoSize) / 2, logoSize, logoSize, undefined, 'FAST');
        doc.addImage(artwork[1], 'PNG', 0, height - footerHeight, width, footerHeight);
        drawText(doc, 'Generated: ' + generated, 12, height - footerHeight - 4);
        drawText(doc, 'Page ' + page + ' of ' + pages, width - 12, height - footerHeight - 4, { align: 'right' });
      }
      doc.save(options.filename || 'report.pdf');
      if (global.notify) {
        return global.notify.close().then(function () {
          global.notify.success('PDF ready');
        });
      }
    }).catch(function (error) {
      return (global.notify ? global.notify.close() : Promise.resolve()).then(function () {
        throw error;
      });
    });
  }

  global.EXPORT_STYLE = exportStyle;
  global.sanitizeExportText = sanitizeExportText;
  global.exportTablePdf = exportTablePdf;
  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-export-table-pdf]');
    if (!button) return;
    var table = document.querySelector(button.getAttribute('data-table') || '');
    if (!table) throw new Error('The table to export was not found.');
    var rows = Array.prototype.slice.call(table.querySelectorAll('tr'));
    var columns = rows.length ? Array.prototype.slice.call(rows.shift().querySelectorAll('th,td')).map(function (cell) { return cell.textContent.trim(); }) : [];
    var body = rows.map(function (row) {
      return Array.prototype.slice.call(row.querySelectorAll('th,td')).map(function (cell) { return cell.textContent.trim(); });
    });
    exportTablePdf({
      title: button.getAttribute('data-title') || '',
      subtitle: button.getAttribute('data-subtitle') || '',
      columns: columns,
      rows: body,
      filename: button.getAttribute('data-filename') || 'report.pdf',
      orientation: button.getAttribute('data-orientation') || 'portrait'
    }).catch(function (error) {
      if (global.notify) global.notify.error('PDF export failed', error.message || 'Unable to prepare the PDF.');
      else throw error;
    });
  });
}(window));

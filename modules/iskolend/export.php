<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';
require_once '../../includes/db.php';

$status = $_GET['status'] ?? '';
if (!is_string($status)) {
    $status = '';
}
$where = '1=1';
$params = [];
$types = '';
if ($status === 'Borrowed' || $status === 'Returned') {
    $where .= ' AND status = ?';
    $params[] = $status;
    $types .= 's';
}
$overdue_expression = iskolend_overdue_sql('b');
$days_late_expression = iskolend_days_late_sql('b');
$returned_late_expression = iskolend_returned_late_sql('b');
$deadline = get_iskolend_return_deadline(get_pdo_connection());
$stmt = $conn->prepare(
    "SELECT b.*, {$overdue_expression} AS overdue, {$days_late_expression} AS days_late,
            {$returned_late_expression} AS returned_late,
            COALESCE(NULLIF(b.section, ''), s.section, '') AS section
     FROM iskolend_borrow b
     LEFT JOIN students s ON s.student_no = b.student_no
     WHERE $where ORDER BY b.date_borrowed ASC"
);
if ($params) {
    $stmt->bind_param($types, ...$params);
}
$stmt->execute();
$result = $stmt->get_result();
$rows = [];
while ($row = $result->fetch_assoc()) {
    $rows[] = [
        $row['full_name'] . ' (' . $row['student_no'] . ')',
        format_student_class(
            (string)$row['program'],
            (string)$row['year_level'],
            (string)$row['section']
        ),
        $row['item_name'],
        (int)($row['quantity'] ?? $row['qty_borrowed']),
        date('M j, Y g:i A', strtotime($row['date_borrowed'])),
        $row['due_date'] ? date('M j, Y', strtotime($row['due_date'])) . ', ' . date('g:i A', strtotime($deadline)) : '—',
        $row['date_returned'] ? date('M j, Y g:i A', strtotime($row['date_returned'])) : '—',
        $row['condition_on_return'] ?? '—',
        !empty($row['overdue']) ? (int)$row['days_late'] : (!empty($row['returned_late']) ? 'Returned late' : '—'),
        !empty($row['overdue']) ? 'Overdue' : $row['status'],
    ];
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csc-base" content="../../">
  <title>ISKOLEND Report</title>
</head>
<body>
  <p id="exportStatus">Preparing the ISKOLEND report PDF…</p>
  <script src="../../assets/vendor/jspdf/jspdf.umd.min.js"></script>
  <script src="../../assets/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
  <script src="../../assets/js/pdf-export.js"></script>
  <script>
    window.addEventListener('load', function () {
      window.exportTablePdf({
        title: 'ISKOLEND Borrow / Return Report',
        subtitle: <?php echo json_encode($status ? 'Status: ' . $status : 'All records', JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP); ?>,
        columns: ['Student', 'Class', 'Item', 'Qty', 'Borrowed', 'Due date', 'Returned', 'Condition', 'Days late', 'Status'],
        rows: <?php echo json_encode($rows, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE); ?>,
        filename: 'iskolend-report.pdf',
        orientation: 'portrait',
        horizontalPageBreak: true,
        horizontalPageBreakRepeat: [0]
      }).then(function () {
        document.getElementById('exportStatus').textContent = 'The ISKOLEND report PDF has been generated.';
      }).catch(function (error) {
        document.getElementById('exportStatus').textContent = 'PDF export failed: ' + error.message;
        console.error(error);
      });
    });
  </script>
</body>
</html>

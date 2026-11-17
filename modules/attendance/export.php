<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';

$from = $_GET['from'] ?? '';
$to = $_GET['to'] ?? '';
$where = '1=1';
$params = [];
$types = '';
if ($from) {
    $where .= ' AND log_date >= ?';
    $params[] = $from;
    $types .= 's';
}
if ($to) {
    $where .= ' AND log_date <= ?';
    $params[] = $to;
    $types .= 's';
}
$stmt = $conn->prepare("SELECT * FROM attendance_records WHERE $where ORDER BY log_date ASC, time_in ASC");
if ($params) {
    $stmt->bind_param($types, ...$params);
}
$stmt->execute();
$result = $stmt->get_result();
$rows = [];
while ($row = $result->fetch_assoc()) {
    $hours = '—';
    if ($row['time_in'] && $row['time_out']) {
        $diff = (strtotime($row['time_out']) - strtotime($row['time_in'])) / 3600;
        $hours = number_format($diff, 2);
    }
    $rows[] = [
        date('M d, Y', strtotime($row['log_date'])),
        $row['full_name'],
        $row['position'],
        $row['time_in'] ? date('g:i A', strtotime($row['time_in'])) : '—',
        $row['time_out'] ? date('g:i A', strtotime($row['time_out'])) : 'Still In',
        $hours,
    ];
}
$date_range = ($from ? 'From ' . date('M d, Y', strtotime($from)) : 'All records') .
    ($to ? ' to ' . date('M d, Y', strtotime($to)) : '');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csc-base" content="../../">
  <title>Officer Attendance Report</title>
</head>
<body>
  <p id="exportStatus">Preparing the attendance report PDF…</p>
  <script src="../../assets/vendor/jspdf/jspdf.umd.min.js"></script>
  <script src="../../assets/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
  <script src="../../assets/js/pdf-export.js"></script>
  <script>
    window.addEventListener('load', function () {
      window.exportTablePdf({
        title: 'Officer Attendance Report',
        subtitle: <?php echo json_encode($date_range, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP); ?>,
        columns: ['Date', 'Officer', 'Position', 'Time In', 'Time Out', 'Hours'],
        rows: <?php echo json_encode($rows, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE); ?>,
        filename: 'officer-attendance-report.pdf',
        orientation: 'portrait'
      }).then(function () {
        document.getElementById('exportStatus').textContent = 'The attendance report PDF has been generated.';
      }).catch(function (error) {
        document.getElementById('exportStatus').textContent = 'PDF export failed: ' + error.message;
        console.error(error);
      });
    });
  </script>
</body>
</html>

<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';
require_once '../../includes/db.php';

$from = $_GET['from'] ?? '';
$to = $_GET['to'] ?? '';
$is_valid_date = static function ($value): bool {
    if (!is_string($value) || $value === '') {
        return false;
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value;
};
if (($from !== '' && !$is_valid_date($from)) || ($to !== '' && !$is_valid_date($to)) ||
    ($from !== '' && $to !== '' && $from > $to)) {
    http_response_code(400);
    exit('Choose a valid date range.');
}

$where = [];
$params = [];
if ($from !== '') {
    $where[] = 'records.date_time >= ?';
    $params[] = $from . ' 00:00:00';
}
if ($to !== '') {
    $where[] = 'records.date_time < DATE_ADD(?, INTERVAL 1 DAY)';
    $params[] = $to . ' 00:00:00';
}
$where_sql = $where ? 'WHERE ' . implode(' AND ', $where) : '';
$stmt = $conn->prepare(
    "SELECT records.student_no, records.full_name, records.program, records.year_level,
            students.section, records.is_colored, records.own_paper, records.amount_paid, records.date_time
     FROM printan_records AS records
     LEFT JOIN students ON students.student_no = records.student_no
     {$where_sql}
     ORDER BY records.date_time ASC"
);
if ($params) {
    $types = str_repeat('s', count($params));
    $stmt->bind_param($types, ...$params);
}
$stmt->execute();
$result = $stmt->get_result();
$rows = [];
while ($row = $result->fetch_assoc()) {
    $rows[] = [
        date('M d, Y g:i A', strtotime($row['date_time'])),
        $row['student_no'],
        $row['full_name'],
        format_student_class(
            (string)$row['program'],
            (string)$row['year_level'],
            (string)($row['section'] ?? '')
        ),
        $row['is_colored'] ? 'Colored' : 'B&W',
        $row['own_paper'] ? 'Brought own' : 'CSC paper',
        'PHP ' . number_format((float)$row['amount_paid'], 2),
    ];
}
$date_range = ($from !== '' ? 'From ' . date('M d, Y', strtotime($from)) : 'All records') .
    ($to !== '' ? ' to ' . date('M d, Y', strtotime($to)) : '');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csc-base" content="../../">
  <title>Printan ng Bayan Ledger</title>
</head>
<body>
  <p id="exportStatus">Preparing the Printan ledger PDF…</p>
  <script src="../../assets/vendor/jspdf/jspdf.umd.min.js"></script>
  <script src="../../assets/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
  <script src="../../assets/js/pdf-export.js"></script>
  <script>
    window.addEventListener('load', function () {
      window.exportTablePdf({
        title: 'Printan ng Bayan Transaction Ledger',
        subtitle: <?php echo json_encode($date_range, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP); ?>,
        columns: ['Date / Time', 'Student No.', 'Name', 'Class', 'Color', 'Own Paper', 'Amount'],
        rows: <?php echo json_encode($rows, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE); ?>,
        filename: 'printan-ledger.pdf',
        orientation: 'portrait',
        horizontalPageBreak: true,
        horizontalPageBreakRepeat: [0, 1]
      }).then(function () {
        document.getElementById('exportStatus').textContent = 'The Printan ledger PDF has been generated.';
      }).catch(function (error) {
        document.getElementById('exportStatus').textContent = 'PDF export failed: ' + error.message;
        console.error(error);
      });
    });
  </script>
</body>
</html>
